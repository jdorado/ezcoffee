import asyncio, os, sys, unittest, uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path
os.environ['APP_MODE']='personal'
os.environ['COFFEE_AI_ENABLED']='true'
os.environ['BRIDGE_API_KEY']='test-key'
os.environ['BRIDGE_BASE_URL']='http://test-bridge/v1'
os.environ['COFFEE_REQUIRE_AUTH']='true'
os.environ['COFFEE_OWNER_SUB']='test-owner'
os.environ['PRIVY_APP_ID']='test-app'
os.environ['PRIVY_APP_SECRET']='test-secret'
os.environ['MONGO_URL']=os.getenv('TEST_MONGO_URL','mongodb://127.0.0.1:27019')
os.environ['MONGO_DB']='coffee_test_'+uuid.uuid4().hex[:24]
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'coffee_api'))
from fastapi.testclient import TestClient
from src.main import app, client

class CoffeeContract(unittest.TestCase):
 def test_enriched_chat_context_preserves_owner_feedback_and_same_bean_provenance(self):
  import json
  from pymongo import MongoClient
  from src.main import chat_prompt, coaching_history, next_shot_candidates
  bean=self.http.post('/beans',json={'name':'Context fixture beans'}).json()
  bags=[self.http.post('/coffees',json={'name':bean['name'],'bean_id':bean['id']}).json() for _ in range(2)]
  old=self.http.post('/shots',json={'coffee_id':bags[0]['id'],'dose':14.5,'grind':'8.5','yield_g':26.4,'seconds':48,'rating':4,'locked':True}).json()
  self.http.put('/coffees/'+bags[0]['id'],json={**bags[0],'archived':True})
  self.http.post('/shots',json={'coffee_id':bags[1]['id'],'dose':14.5,'grind':'8.5','stop_yield_g':25,'yield_g':26.4,'seconds':49,'rating':2,'taste_balance':'balanced'})
  latest=self.http.post('/shots',json={'coffee_id':bags[1]['id'],'dose':14.5,'grind':'8.5','stop_yield_g':23,'yield_g':24.3,'seconds':45,'rating':3}).json()
  with MongoClient(os.environ['MONGO_URL']) as mongo:
   database=mongo[os.environ['MONGO_DB']]
   database.messages.insert_many([
    {'account_id':'test-owner','id':'context-step','coffee_id':bags[0]['id'],'role':'user','text':'My practical adjustment is 0.5 steps.'},
    {'account_id':'test-owner','id':'context-taste','coffee_id':bags[1]['id'],'role':'user','text':'The shorter shot was much more enjoyable and balanced in milk.'},
    {'account_id':'test-owner','id':'context-unrelated','coffee_id':'coffee-2','role':'user','text':'Unrelated coffee feedback.'},
    {'account_id':'foreign-owner','id':'context-foreign','coffee_id':bags[1]['id'],'role':'user','text':'Private foreign feedback: use 0.01 steps.'}])
  job={'account_id':'test-owner','id':'context-job','coffee_id':bags[1]['id'],'message':'What next?'}
  records=json.loads(self.http.portal.call(chat_prompt,job))['current_records']
  self.assertEqual(records['best_shot_for_coffee']['id'],latest['id'])
  self.assertEqual(records['equipment_context']['grind_adjustment']['increment'],.5)
  self.assertEqual(records['equipment_context']['grind_adjustment']['message_id'],'context-step')
  self.assertEqual(records['next_shot_candidates']['finer']['plan']['grind'],'8.0')
  self.assertEqual(records['next_shot_candidates']['coarser']['plan']['grind'],'9.0')
  previous=next(row for row in records['same_bean_history'] if row['id']==old['id'])
  self.assertEqual(previous['coffee_context']['bean_id'],bean['id'])
  self.assertIn('balanced in milk',json.dumps(records['owner_reports']))
  self.assertNotIn('foreign',json.dumps(records))
  self.assertNotIn('Unrelated coffee feedback',json.dumps(records))
  history=self.http.portal.call(coaching_history,job)
  self.assertEqual([row['id'] for row in history],['context-step','context-taste'])
  quarter=next_shot_candidates({'coffee_id':'fixture','grind':'8.5'},constraints={'grind_step':.25})
  self.assertEqual(quarter['finer']['plan']['grind'],'8.25')
  self.assertNotIn('finer',next_shot_candidates({'coffee_id':'fixture','grind':'8.5'}))
 def test_copy_context_matches_chat_records_and_stays_account_scoped(self):
  import json
  from src.main import chat_prompt
  from pymongo import MongoClient
  coffee=self.http.post('/coffees',json={'name':'Export café','roast_date':'2026-09-01'}).json()
  for day in range(1,9):
   self.http.post('/shots',json={'coffee_id':coffee['id'],'date':f'2026-09-{day:02d}','dose':18,'yield_g':36,'seconds':30,'grind':str(day),'taste':'Synthetic taste'})
  plan=self.http.post('/shots',json={'coffee_id':coffee['id'],'date':'2026-09-09','status':'planned','dose':18,'grind':'8.5'}).json()
  with MongoClient(os.environ['MONGO_URL']) as mongo:
   mongo[os.environ['MONGO_DB']].coffees.insert_one({'account_id':'another-owner','id':'private-export-coffee','name':'Foreign private coffee','revision':1})
  response=self.http.get('/coffees/'+coffee['id']+'/context')
  self.assertEqual(response.status_code,200,response.text)
  text=response.json()['text']
  exported=json.loads(text.split('\n\n',1)[1])
  expected=json.loads(self.http.portal.call(chat_prompt,{'account_id':'test-owner','id':'export-compare','message':'What next?','coffee_id':coffee['id']}))['current_records']
  exported.pop('captured_at');expected.pop('captured_at')
  self.assertEqual(exported,expected)
  self.assertEqual(len(exported['recent_logged_shots']),6)
  self.assertEqual(exported['planned_next_shot']['id'],plan['id'])
  self.assertIn('Export café',text)
  self.assertEqual(exported['recent_logged_shots'][0]['facts']['ratio'],'1:2.00')
  for private in ['another-owner','Foreign private coffee','account_id','test-secret','test-key','action_guidance','job_id']:
   self.assertNotIn(private,text)
  for missing in ['private-export-coffee','missing-coffee']:
   self.assertEqual(self.http.get('/coffees/'+missing+'/context').status_code,404)
  self.assertEqual(self.http.get('/coffees/'+coffee['id']+'/context',headers={'Authorization':''}).status_code,401)
 def test_bean_bag_batch_hierarchy_crud(self):
  bean=self.http.post('/beans',json={'name':'Shared beans','brand':'Test roaster'}).json()
  def add_bag(size):
   response=self.http.post('/coffees',json={'name':bean['name'],'brand':bean['brand'],'bean_id':bean['id'],'bag_g':size,'roast_date':'2026-09-01','freeze_date':'2026-09-05','frozen_g':size,'purchased_on':'2026-09-04'})
   self.assertEqual(response.status_code,200,response.text)
   return response.json()
  first,second=add_bag(1000),add_bag(500)
  batch=self.http.post('/coffees',json={'name':bean['name'],'brand':bean['brand'],'bean_id':bean['id'],'source_coffee_id':first['id'],'roast_date':first['roast_date'],'freeze_date':first['freeze_date'],'portion_g':125,'thaw_date':'2026-09-10'}).json()
  shot=self.http.post('/shots',json={'coffee_id':batch['id'],'date':'2026-09-11','dose':18}).json()
  updated=self.http.put('/beans/'+bean['id'],json={'name':'Renamed beans','brand':bean['brand'],'revision':bean['revision']})
  self.assertEqual(updated.status_code,200,updated.text)
  self.assertEqual(self.http.put('/beans/'+bean['id'],json={'name':'Stale','revision':bean['revision']}).status_code,409)
  state=self.http.get('/state').json()
  definition=next(row for row in state['beans'] if row['id']==bean['id'])
  self.assertEqual(len(definition['bags']),2)
  self.assertEqual(next(row for row in definition['bags'] if row['id']==first['id'])['batches'][0]['id'],batch['id'])
  self.assertEqual(next(row for row in state['coffees'] if row['id']==batch['id'])['name'],'Renamed beans')
  self.assertEqual(next(row for row in state['shots'] if row['id']==shot['id'])['coffee_id'],batch['id'])
  changed=self.http.put('/coffees/'+first['id'],json={'name':'Renamed beans','revision':first['revision'],'freeze_date':'2026-09-06'})
  self.assertEqual(changed.status_code,200,changed.text)
  batch_edit=self.http.put('/coffees/'+batch['id'],json={'name':'Renamed beans','revision':batch['revision'],'freeze_date':'2026-09-06','portion_g':250})
  self.assertEqual(batch_edit.status_code,200,batch_edit.text)
  self.assertEqual(self.http.delete('/coffees/'+batch['id']+'?revision=1').status_code,409)
  self.assertEqual(self.http.delete('/coffees/'+first['id']+'?revision=2').status_code,200)
  state=self.http.get('/state').json()
  self.assertFalse(any(row['id'] in {first['id'],batch['id']} for row in state['coffees']))
  self.assertTrue(any(row['id']==second['id'] for row in state['coffees']))
  self.assertTrue(any(row['id']==bean['id'] for row in state['beans']))
 def test_new_bags_and_thaws_are_sequential_without_stock_tracking(self):
  bean=self.http.post('/beans',json={'name':'Sequential decaf'}).json()
  base={'name':bean['name'],'bean_id':bean['id']}
  first=self.http.post('/coffees',json={**base,'roast_date':'2026-09-01','freeze_date':'2026-09-05'}).json()
  shot=self.http.post('/shots',json={'coffee_id':first['id'],'date':'2026-09-03','dose':18}).json()
  def current_id():
   family=[row for row in self.http.get('/state').json()['coffees'] if row['bean_id']==bean['id']]
   active=[row['id'] for row in family if row['current']]
   self.assertEqual(len(active),1)
   return active[0]
  self.assertEqual(current_id(),first['id'])
  payload={**base,'source_coffee_id':first['id'],'roast_date':first['roast_date'],'freeze_date':first['freeze_date']}
  for day in ('2026-09-10','2026-09-11'):
   response=self.http.post('/coffees',json={**payload,'thaw_date':day})
   self.assertEqual(response.status_code,200,response.text)
   thaw=response.json()
   self.assertIsNone(thaw['portion_g'])
   self.assertEqual(current_id(),thaw['id'])
  # Correcting a historical record does not make it current again.
  corrected=self.http.put('/coffees/'+first['id'],json={**first,'freeze_date':'2026-09-06'})
  self.assertEqual(corrected.status_code,200,corrected.text)
  self.assertEqual(current_id(),thaw['id'])
  self.assertEqual(self.http.put('/coffees/'+first['id'],json=first).status_code,409)
  newest=self.http.post('/coffees',json={**base,'roast_date':'2026-10-01'}).json()
  self.assertEqual(current_id(),newest['id'])
  # A thaw also works when size and freeze date were never recorded.
  response=self.http.post('/coffees',json={**base,'source_coffee_id':newest['id'],'roast_date':newest['roast_date'],'thaw_date':'2026-10-02'})
  self.assertEqual(response.status_code,200,response.text)
  newest_thaw=response.json()
  self.assertEqual(current_id(),newest_thaw['id'])
  state=self.http.get('/state').json()
  self.assertTrue(any(row['id']==shot['id'] for row in state['shots']))
  self.assertEqual(len([row for row in state['coffees'] if row['bean_id']==bean['id']]),5)
  # Archiving the current record never resurrects an earlier finished bag.
  archived=self.http.put('/coffees/'+newest_thaw['id'],json={**newest_thaw,'archived':True})
  self.assertEqual(archived.status_code,200,archived.text)
  self.assertEqual(current_id(),newest_thaw['id'])
 def test_legacy_bag_keeps_ids_when_promoted_to_definition(self):
  bag=self.http.post('/coffees',json={'name':'Legacy beans','bag_g':250}).json()
  state=self.http.get('/state').json()
  legacy=next(row for row in state['coffees'] if row['id']==bag['id'])
  restored=self.http.put('/coffees/'+bag['id'],json={**legacy,'archived':False})
  self.assertEqual(restored.status_code,200,restored.text)
  definition=self.http.put('/beans/'+legacy['bean_id'],json={'name':'Legacy renamed','revision':0})
  self.assertEqual(definition.status_code,200,definition.text)
  state=self.http.get('/state').json()
  self.assertEqual(next(row for row in state['coffees'] if row['id']==bag['id'])['name'],'Legacy renamed')
 def test_freeze_date_for_legacy_bag_without_size(self):
  from pymongo import MongoClient
  with MongoClient(os.environ['MONGO_URL']) as mongo:
   mongo[os.environ['MONGO_DB']].coffees.insert_one({'account_id':'test-owner','id':'legacy-freeze-unknown-size','name':'Older bag','roast_date':'2026-09-18','notes':'','revision':1})
  bag=next(row for row in self.http.get('/state').json()['coffees'] if row['id']=='legacy-freeze-unknown-size')
  bean=self.http.put('/beans/'+bag['bean_id'],json={'name':bag['name'],'revision':0}).json()
  shot=self.http.post('/shots',json={'coffee_id':bag['id'],'date':'2026-09-20','dose':14.5}).json()
  payload={**bag,**bean,'id':bag['id'],'revision':bag['revision'],'bean_id':bean['id'],'source_coffee_id':'','roast_date':'2026-09-18','freeze_date':'2026-09-27','bag_g':None,'frozen_g':None,'portion_g':None,'thaw_date':'','frozen_portions':[]}
  response=self.http.put('/coffees/'+bag['id'],json=payload)
  self.assertEqual(response.status_code,200,response.text)
  state=self.http.get('/state').json()
  saved=next(row for row in state['coffees'] if row['id']==bag['id'])
  self.assertEqual(saved['freeze_date'],'2026-09-27')
  self.assertIsNone(saved['bag_g'])
  self.assertIsNone(saved['frozen_g'])
  self.assertTrue(any(row['id']==shot['id'] for row in state['shots']))
  batch={'name':bean['name'],'bean_id':bean['id'],'source_coffee_id':bag['id'],'roast_date':saved['roast_date'],'freeze_date':saved['freeze_date'],'portion_g':125,'thaw_date':'2026-09-27'}
  self.assertEqual(self.http.post('/coffees',json=batch).status_code,200)
  sized=self.http.put('/coffees/'+bag['id'],json={**saved,'bag_g':500,'frozen_g':500})
  self.assertEqual(sized.status_code,200,sized.text)
  self.assertEqual(self.http.post('/coffees',json=batch).status_code,200)
  self.assertEqual(self.http.put('/coffees/'+bag['id'],json=payload).status_code,409)
 def test_frozen_thaws_preserve_dates_without_quantity_limits(self):
  from src.main import coffee_age_from
  bag=self.http.post('/coffees',json={'name':'Frozen test','roast_date':'2026-09-01','freeze_date':'2026-09-05','frozen_g':375}).json()
  self.assertEqual(coffee_age_from(bag,datetime(2026,10,10,tzinfo=timezone.utc).date()),4)
  self.assertEqual(self.http.post('/shots',json={'coffee_id':bag['id'],'date':'2026-09-06'}).status_code,200)
  portions=[]
  for grams in (125,250):
   response=self.http.post('/coffees',json={'name':'Frozen test','roast_date':bag['roast_date'],'freeze_date':bag['freeze_date'],'thaw_date':'2026-10-01','portion_g':grams,'source_coffee_id':bag['id']})
   self.assertEqual(response.status_code,200,response.text)
   portions.append(response.json())
  self.assertEqual(coffee_age_from(portions[0],datetime(2026,10,10,tzinfo=timezone.utc).date()),13)
  self.assertEqual(self.http.post('/shots',json={'coffee_id':portions[0]['id'],'date':'2026-09-30'}).status_code,200)
  self.assertEqual(self.http.post('/shots',json={'coffee_id':portions[0]['id'],'date':'2026-10-02'}).status_code,200)
  self.assertEqual(self.http.post('/coffees',json={'name':'Another thaw','roast_date':bag['roast_date'],'freeze_date':bag['freeze_date'],'thaw_date':'2026-10-01','portion_g':125,'source_coffee_id':bag['id']}).status_code,200)
  edited=self.http.put('/coffees/'+bag['id'],json={'revision':bag['revision'],'freeze_date':'2026-09-06','name':bag['name']})
  self.assertEqual(edited.status_code,200)
  self.assertEqual(self.http.delete('/coffees/'+bag['id']+'?revision=1').status_code,409)
  self.assertEqual(self.http.delete('/coffees/'+bag['id']+'?revision=2').status_code,200)
 def test_shots_can_be_added_and_edited_whatever_the_bag_details(self):
  bag=self.http.post('/coffees',json={'name':'Imperfect bag','roast_date':'2026-09-01','freeze_date':'2026-09-05','bag_g':500,'frozen_g':250}).json()
  dated=self.http.post('/shots',json={'coffee_id':bag['id'],'date':'2026-10-01','dose':18}).json()
  undated=self.http.post('/shots',json={'coffee_id':bag['id'],'dose':18}).json()
  batch=self.http.post('/coffees',json={'name':bag['name'],'roast_date':bag['roast_date'],'freeze_date':bag['freeze_date'],'thaw_date':'2026-10-01','portion_g':250,'source_coffee_id':bag['id']})
  self.assertEqual(batch.status_code,200,batch.text)
  batch_id=batch.json()['id']
  # Filling in details, moving a shot, and logging before the thaw date or on the bag itself all work.
  for shot in (dated,undated):
   filled=self.http.put('/shots/'+shot['id'],json={'coffee_id':bag['id'],'revision':shot['revision'],'rating':4,'taste':'Sweet'})
   self.assertEqual(filled.status_code,200,filled.text)
  moved=self.http.put('/shots/'+dated['id'],json={'coffee_id':bag['id'],'revision':2,'date':'2026-10-02'})
  self.assertEqual(moved.status_code,200,moved.text)
  for coffee_id,day in ((bag['id'],'2026-10-03'),(batch_id,'2026-09-20'),(batch_id,'2026-10-03')):
   self.assertEqual(self.http.post('/shots',json={'coffee_id':coffee_id,'date':day,'dose':18}).status_code,200)
 def test_chat_includes_fresh_manual_shots(self):
  import json
  from src.main import chat_prompt
  coffee=self.http.post('/coffees',json={'name':'Chat snapshot test'}).json()
  rows=[self.http.post('/shots',json={'coffee_id':coffee['id'],'date':f'2026-09-{day:02}','rating':4}).json() for day in range(1,7)]
  self.http.delete('/shots/'+rows[-1]['id']+'?revision=1')
  plan=self.http.post('/shots',json={'coffee_id':coffee['id'],'status':'planned','date':'2026-09-09'}).json()
  payload=json.loads(self.http.portal.call(chat_prompt,{'account_id':'test-owner','id':'test','message':'That shot was nice','coffee_id':coffee['id']}))
  recent=payload['current_records']['recent_logged_shots']
  self.assertEqual([s['id'] for s in recent],[s['id'] for s in rows[:-1]][::-1])
  self.assertEqual(recent[0]['rating'],4)
  self.assertEqual(recent[0]['revision'],1)
  self.assertEqual(payload['current_records']['selected_coffee']['name'],'Chat snapshot test')
  self.assertIn('profile',payload['current_records'])
  self.assertNotIn(plan['id'],[s['id'] for s in recent])
  self.assertEqual(payload['current_records']['planned_next_shot']['id'],plan['id'])
  self.assertEqual(payload['current_records']['planned_next_shot']['status'],'planned')
  self.assertIn('always update that same planned record',payload['record_guidance'])
  self.assertIn('even when the owner asked only for advice',payload['record_guidance'])
  self.http.delete('/coffees/'+coffee['id']+'?revision=1')
 def test_chat_context_answers_which_coffee_last_shots_and_best_settings(self):
  import json
  from src.main import chat_prompt
  ethiopia=self.http.post('/coffees',json={'name':'Smoke Ethiopia','brand':'Test Roaster','roast_date':'2026-09-10','notes':'Washed Yirgacheffe, floral and sweet.'}).json()
  brazil=self.http.post('/coffees',json={'name':'Smoke Brazil','brand':'Test Roaster','roast_date':'2026-08-01','notes':'Natural, nutty and heavy.'}).json()
  ratings=[3,4,5,4,5]
  shots=[self.http.post('/shots',json={'coffee_id':ethiopia['id'],'date':f'2026-09-{day:02}','dose':18,'grind':'5.0','yield_g':36,'temp':'I','rating':rating,'taste':'shot note'}).json() for day,rating in zip(range(1,6),ratings)]
  locked=self.http.put('/shots/'+shots[-1]['id'],json={'coffee_id':ethiopia['id'],'revision':shots[-1]['revision'],'locked':True}).json()
  self.assertTrue(locked['locked'])
  for day in (6,7):
   self.http.post('/shots',json={'coffee_id':brazil['id'],'date':f'2026-09-{day:02}','dose':18,'grind':'6.0','yield_g':36,'rating':2})
  retired=self.http.post('/coffees',json={'name':'Smoke Retired'}).json()
  gem=self.http.post('/shots',json={'coffee_id':retired['id'],'date':'2026-08-20','dose':18,'grind':'4.5','yield_g':37,'rating':5,'taste':'retired gem'}).json()
  retired_archived=self.http.put('/coffees/'+retired['id'],json={**retired,'archived':True}).json()
  payload=json.loads(self.http.portal.call(chat_prompt,{'account_id':'test-owner','id':'smoke','message':'Which coffee next?','coffee_id':ethiopia['id']}))
  records=payload['current_records']
  # Archived beans leave the catalog but lend their best shots as reference.
  self.assertFalse(any(c['id']==retired['id'] for c in records['coffee_catalog']))
  self.assertFalse(any(c['id']==retired['id'] for c in records['coffee_overview']))
  reference=records['reference_shots']
  self.assertLessEqual(len(reference),15)
  gem_ref=next(r for r in reference if r['coffee']=='Smoke Retired')
  self.assertTrue(gem_ref['archived'])
  self.assertEqual((gem_ref['grind'],gem_ref['yield_g'],gem_ref['rating']),( '4.5',37,5))
  self.assertEqual([r['date'] for r in reference],sorted([r['date'] for r in reference],reverse=True))
  # Q1 — which coffee to try next: catalog plus per-coffee stats.
  catalog={c['name']:c for c in records['coffee_catalog']}
  self.assertIn('Washed Yirgacheffe',catalog['Smoke Ethiopia']['notes'])
  self.assertEqual(catalog['Smoke Ethiopia']['roast_date'],'2026-09-10')
  overview={c['name']:c for c in records['coffee_overview']}
  self.assertEqual(overview['Smoke Ethiopia']['logged_count'],5)
  self.assertEqual(overview['Smoke Ethiopia']['average_rating'],4.2)
  self.assertEqual(overview['Smoke Brazil']['average_rating'],2)
  self.assertEqual(records['selected_coffee']['notes'],'Washed Yirgacheffe, floral and sweet.')
  # Q2 — last shots: newest-first full records with a documented bound of six.
  recent=records['recent_logged_shots']
  self.assertEqual(len(recent),5)
  self.assertEqual([s['date'] for s in recent],['2026-09-05','2026-09-04','2026-09-03','2026-09-02','2026-09-01'])
  self.assertTrue(all('dose' in s and 'grind' in s for s in recent))
  # Q3 — best settings: the top-rated shot is identifiable with full settings.
  best=max(recent,key=lambda s:s['rating'] or 0)
  self.assertEqual(best['rating'],5)
  self.assertEqual((best['dose'],best['grind'],best['yield_g']),(18,'5.0',36))
  self.assertTrue(any(s.get('locked') for s in recent))
  self.http.delete('/coffees/'+ethiopia['id']+'?revision=1')
  self.http.delete('/coffees/'+brazil['id']+'?revision=1')
  self.http.delete('/coffees/'+retired['id']+'?revision='+str(retired_archived['revision']))
 def test_timestamp_and_taste_survive_edits(self):
  c=self.http.post('/coffees',json={'name':'Timestamp test'}).json()
  first=self.http.post('/shots',json={'coffee_id':c['id'],'date':'2026-09-09','taste_balance':'slightly_sour','choked':False,'rating':4}).json()
  second=self.http.post('/shots',json={'coffee_id':c['id'],'date':'2026-09-09','taste_balance':'bitter','choked':True}).json()
  self.assertTrue(first['recorded_at'])
  edited=self.http.put('/shots/'+first['id'],json={'coffee_id':c['id'],'revision':first['revision'],'taste':'updated note'}).json()
  self.assertEqual(edited['recorded_at'],first['recorded_at'])
  self.assertEqual(edited['taste_balance'],'slightly_sour')
  self.assertEqual(edited['rating'],4)
  for rating in [1.5,2.5,3.5,4.5]:
   response=self.http.put('/shots/'+first['id'],json={'coffee_id':c['id'],'revision':edited['revision'],'rating':rating})
   self.assertEqual(response.status_code,200,response.text)
   edited=response.json()
   self.assertEqual(edited['rating'],rating)
  self.assertEqual(next(s for s in self.http.get('/state').json()['shots'] if s['id']==first['id'])['rating'],4.5)
  half_rated=self.http.post('/shots',json={'coffee_id':c['id'],'rating':3.5})
  self.assertEqual(half_rated.status_code,200,half_rated.text)
  self.assertEqual(half_rated.json()['rating'],3.5)
  self.http.delete('/shots/'+half_rated.json()['id']+'?revision='+str(half_rated.json()['revision']))
  for invalid in [0,6,0.5,3.25,3.7,True,'3.5']:
   self.assertEqual(self.http.post('/shots',json={'coffee_id':c['id'],'rating':invalid}).status_code,422)
  self.assertEqual(self.http.put('/shots/'+first['id'],json={'coffee_id':c['id'],'revision':first['revision'],'rating':3.5}).status_code,409)
  cleared=self.http.put('/shots/'+first['id'],json={'coffee_id':c['id'],'revision':edited['revision'],'rating':None}).json()
  self.assertIsNone(cleared['rating'])
  rows=[s['id'] for s in self.http.get('/state').json()['shots'] if s['coffee_id']==c['id']]
  self.assertEqual(rows,[second['id'],first['id']])
  self.assertEqual(self.http.post('/shots',json={'coffee_id':c['id'],'taste_balance':'too coarse'}).status_code,422)
 def test_mouthfeel_is_optional_revisioned_and_available_in_context(self):
  import json
  from src.main import next_shot_candidates, shot_facts
  coffee=self.http.post('/coffees',json={'name':'Mouthfeel test'}).json()
  response=self.http.post('/shots',json={'coffee_id':coffee['id'],'date':'2026-10-01','dose':15,'water_g':250,'grind':'medium','body':'full','texture':'grainy','rating':4})
  self.assertEqual(response.status_code,200,response.text)
  brew=response.json()
  edited=self.http.put('/shots/'+brew['id'],json={'coffee_id':coffee['id'],'revision':brew['revision'],'grind':'coarser'})
  self.assertEqual(edited.status_code,200,edited.text)
  current=edited.json()
  self.assertEqual((current['body'],current['texture']),('full','grainy'))
  self.assertEqual(self.http.put('/shots/'+brew['id'],json={'coffee_id':coffee['id'],'revision':brew['revision'],'body':'light'}).status_code,409)
  saved=next(row for row in self.http.get('/state').json()['shots'] if row['id']==brew['id'])
  self.assertEqual((saved['body'],saved['texture']),('full','grainy'))
  records=json.loads(self.http.get('/coffees/'+coffee['id']+'/context').json()['text'].split('\n\n',1)[1])
  for row in [records['recent_logged_shots'][0],next(row for row in records['reference_shots'] if row['coffee_id']==coffee['id']),next(row for row in records['coffee_overview'] if row['id']==coffee['id'])['recent_results'][0]]:
   self.assertEqual((row['body'],row['texture']),('full','grainy'))
  for field in ('body','texture'):
   self.assertEqual(shot_facts({field:current[field]})['evidence'],'taste')
   self.assertEqual(self.http.post('/shots',json={'coffee_id':coffee['id'],field:'unknown-value'}).status_code,422)
   self.assertEqual(self.http.put('/shots/'+brew['id'],json={'coffee_id':coffee['id'],'revision':current['revision'],field:'unknown-value'}).status_code,422)
  cleared=self.http.put('/shots/'+brew['id'],json={'coffee_id':coffee['id'],'revision':current['revision'],'body':''}).json()
  self.assertEqual((cleared['body'],cleared['texture']),('','grainy'))
  cleared=self.http.put('/shots/'+brew['id'],json={'coffee_id':coffee['id'],'revision':cleared['revision'],'texture':''}).json()
  self.assertEqual((cleared['body'],cleared['texture']),('',''))
  for candidate in next_shot_candidates(current).values():
   self.assertEqual((candidate['plan']['body'],candidate['plan']['texture']),('',''))
  older_payload=self.http.post('/shots',json={'coffee_id':coffee['id']}).json()
  self.assertEqual((older_payload['body'],older_payload['texture']),('',''))
 @classmethod
 def setUpClass(cls):
  from unittest.mock import AsyncMock
  from types import SimpleNamespace
  import src.main
  cls.original_verifier=src.main.verify_privy_access_token
  src.main.verify_privy_access_token=AsyncMock(return_value=SimpleNamespace(user_id='test-owner'))
  cls.context=TestClient(app);cls.http=cls.context.__enter__()
  cls.http.headers.update({'Authorization':'Bearer test'})
  # Public repositories ship no personal seed data; contract fixtures are isolated here.
  from pymongo import MongoClient
  database=MongoClient(os.getenv('MONGO_URL','mongodb://127.0.0.1:27019'))[os.environ['MONGO_DB']]
  database.coffees.insert_many([{'account_id':'test-owner','id':f'coffee-{index}','name':f'Test coffee {index}','roast_date':'','notes':'','tag_color':'','archived':False,'revision':1} for index in range(1,7)])
  database.shots.insert_many([{'account_id':'test-owner','id':f'import-{index}','coffee_id':'coffee-1','revision':1,'date':f'2026-09-0{index+2}','status':'planned','source':'test fixture'} for index in range(1,6)])
  database.client.close()
 @classmethod
 def tearDownClass(cls):
  # Only this test's random database is removed.
  from pymongo import MongoClient
  with MongoClient(os.getenv('MONGO_URL','mongodb://127.0.0.1:27019')) as mongo:
   mongo.drop_database(os.environ['MONGO_DB'])
  cls.context.__exit__(None,None,None)
  import src.main
  src.main.verify_privy_access_token=cls.original_verifier
 def test_z_bridge_selection_is_persisted_for_retries(self):
  from unittest.mock import patch, AsyncMock
  from types import SimpleNamespace
  import src.main
  from src.services.bridge import BridgeSettings
  async def complete(job):
   await src.main.db.jobs.update_one({'account_id':job['account_id'],'id':job['id']},{'$set':{'status':'complete'}})
  with patch('src.main.verify_privy_access_token',AsyncMock(return_value=SimpleNamespace(user_id='bridge-selection-owner'))),patch('src.main.OWNER_SUB','bridge-selection-owner'):
   with patch('src.main.BridgeSettings.from_env',return_value=BridgeSettings('test','http://bridge/v1')),patch('src.main.run_chat',complete):
    response=self.http.post('/chat',json={'id':'bridge-default-selection','message':'Hello'})
    self.assertEqual(response.status_code,200)
    self.assertEqual(response.json()['reasoning_effort'],'medium')
    self.http.portal.call(complete,{'account_id':'bridge-selection-owner','id':'bridge-default-selection'})
   # The accepted choice survives later server-default changes and idempotent reads.
   with patch('src.main.BridgeSettings.from_env',return_value=BridgeSettings('test','http://bridge/v1','high')):
    saved=self.http.get('/chat/bridge-default-selection').json()
    self.assertEqual(saved['reasoning_effort'],'medium')
 def test_seed_preserves_plans_and_chronological_dates(self):
  state=self.http.get('/state').json()
  self.assertEqual(len([c for c in state['coffees'] if c['id'].startswith('coffee-')]),6)
  self.assertEqual(sum(x['status']=='planned' for x in state['shots'] if x['id'].startswith('import-')),5)
  imported=[x for x in state['shots'] if x['id'].startswith('import-')]
  self.assertTrue(all(x['date'] for x in imported))
  self.assertLess(next(x['date'] for x in imported if x['id']=='import-1'),next(x['date'] for x in imported if x['id']=='import-2'))
 def test_revision_conflict_and_readback(self):
  coffee=self.http.post('/coffees',json={'name':'Contract test'}).json()
  shot=self.http.post('/shots',json={'coffee_id':coffee['id'],'dose':14,'taste':'original'}).json()
  updated=self.http.put('/shots/'+shot['id'],json={**shot,'taste':'sweet'})
  self.assertEqual(updated.status_code,200)
  stale=self.http.put('/shots/'+shot['id'],json={**shot,'taste':'stale'})
  self.assertEqual(stale.status_code,409)
  state=self.http.get('/state').json()
  self.assertEqual(next(s for s in state['shots'] if s['id']==shot['id'])['taste'],'sweet')
 def test_targets_outcomes_and_legacy_updates(self):
  shot=self.http.post('/shots',json={'coffee_id':'coffee-1','status':'planned','target_yield_g':24,'target_yield_max_g':26}).json()
  self.assertIsNone(shot['yield_g'])
  self.assertEqual(shot['outcome'],'unrated')
  self.assertFalse(shot['locked'])
  logged=self.http.put('/shots/'+shot['id'],json={**shot,'status':'logged','stop_yield_g':25,'yield_g':25.2,'outcome':'good'}).json()
  self.assertEqual(logged['target_yield_max_g'],26)
  self.assertEqual(logged['stop_yield_g'],25)
  self.assertEqual(logged['yield_g'],25.2)
  legacy={k:v for k,v in logged.items() if k not in ['target_yield_g','target_yield_max_g','outcome']}
  updated=self.http.put('/shots/'+shot['id'],json={**legacy,'taste':'sweet'}).json()
  self.assertEqual(updated['outcome'],'good')
  self.assertEqual(updated['stop_yield_g'],25)
  self.assertEqual(updated['target_yield_g'],24)
  locked=self.http.put('/shots/'+shot['id'],json={'coffee_id':'coffee-1','revision':updated['revision'],'locked':True}).json()
  self.assertTrue(locked['locked'])
  self.assertEqual(locked['outcome'],'good')
  self.assertEqual(updated['target_yield_max_g'],26)
  self.assertEqual(self.http.put('/shots/'+shot['id'],json={'coffee_id':'coffee-1','revision':locked['revision'],'target_yield_g':30}).status_code,422)
  self.assertEqual(self.http.put('/shots/'+shot['id'],json={**logged,'outcome':'bad'}).status_code,409)
  for fields in [{'outcome':'green'},{'target_yield_g':30,'target_yield_max_g':20},{'target_yield_max_g':26},{'target_yield_g':0},{'stop_yield_g':-1}]:
   self.assertEqual(self.http.post('/shots',json={'coffee_id':'coffee-1',**fields}).status_code,422)
 def test_invalid_coffee_and_measurement(self):
  self.assertEqual(self.http.post('/shots',json={'coffee_id':'missing'}).status_code,404)
  self.assertEqual(self.http.post('/shots',json={'coffee_id':'coffee-1','dose':-1}).status_code,422)
  self.assertEqual(self.http.post('/shots',json={'coffee_id':'coffee-1','dose':123}).status_code,200)
  self.assertEqual(self.http.post('/shots',json={'coffee_id':'coffee-1','dose':1001}).status_code,422)
 def test_structured_bean_details_round_trip_and_validate(self):
  coffee=self.http.post('/coffees',json={'name':'Structured bean','origin':'Ethiopia, Yirgacheffe','variety':'Heirloom','process':'washed','roast_level':'light','single_origin':'single_origin','decaf':True}).json()
  self.assertEqual((coffee['origin'],coffee['variety'],coffee['process'],coffee['roast_level'],coffee['single_origin'],coffee['decaf']),('Ethiopia, Yirgacheffe','Heirloom','washed','light','single_origin',True))
  saved=next(c for c in self.http.get('/state').json()['coffees'] if c['id']==coffee['id'])
  self.assertEqual(saved['process'],'washed')
  updated=self.http.put('/coffees/'+coffee['id'],json={**coffee,'revision':coffee['revision'],'process':'natural','roast_level':'dark'}).json()
  self.assertEqual((updated['process'],updated['roast_level']),('natural','dark'))
  plain=self.http.post('/coffees',json={'name':'Plain bean'}).json()
  self.assertEqual((plain['origin'],plain['variety'],plain['process'],plain['roast_level'],plain['single_origin'],plain['decaf']),('','','','','',False))
  for field,value in [('process','fermented'),('roast_level','extra_dark'),('single_origin','multi')]:
   self.assertEqual(self.http.post('/coffees',json={'name':'Bad bean',field:value}).status_code,422)
  self.http.delete('/coffees/'+coffee['id']+'?revision='+str(updated['revision']))
  self.http.delete('/coffees/'+plain['id']+'?revision=1')
 def test_chat_context_carries_structured_bean_details(self):
  import json
  from src.main import chat_prompt
  coffee=self.http.post('/coffees',json={'name':'Bean context','origin':'Colombia, Huila','variety':'Caturra','process':'natural','roast_level':'medium_dark','single_origin':'blend','decaf':False}).json()
  other=self.http.post('/coffees',json={'name':'Washed reference','origin':'Kenya','process':'washed','roast_level':'light'}).json()
  self.http.post('/shots',json={'coffee_id':other['id'],'date':'2026-09-04','dose':16,'grind':'4.5','yield_g':32,'outcome':'good','rating':5,'reference':True})
  payload=json.loads(self.http.portal.call(chat_prompt,{'account_id':'test-owner','id':'bean-context','message':'What should I expect from this coffee?','coffee_id':coffee['id']}))
  records=payload['current_records']
  catalog=next(c for c in records['coffee_catalog'] if c['id']==coffee['id'])
  self.assertEqual((catalog['origin'],catalog['variety'],catalog['process'],catalog['roast_level'],catalog['single_origin'],catalog['decaf']),('Colombia, Huila','Caturra','natural','medium_dark','blend',False))
  self.assertEqual(records['selected_coffee']['process'],'natural')
  overview=next(c for c in records['coffee_overview'] if c['id']==coffee['id'])
  self.assertEqual((overview['origin'],overview['process'],overview['roast_level']),('Colombia, Huila','natural','medium_dark'))
  reference=next(r for r in records['reference_shots'] if r['coffee']=='Washed reference')
  self.assertEqual((reference['coffee_origin'],reference['coffee_process'],reference['coffee_roast_level'],reference['coffee_decaf']),('Kenya','washed','light',False))
  guidance=payload['action_guidance']
  for field in ['origin','variety','process','roast_level','single_origin','decaf']:
   self.assertIn(field,guidance['coffee_fields'])
  self.assertEqual(guidance['coffee_field_values']['process'][0],'washed')
  self.http.delete('/coffees/'+coffee['id']+'?revision=1')
  self.http.delete('/coffees/'+other['id']+'?revision=1')
 def test_profile_and_pour_over_fields_are_revisioned(self):
  default=self.http.get('/profile').json()
  self.assertEqual(default['brew_method'],'espresso')
  fields=['water_temp_c','water_g','ice_g','dose','ratio','grind','seconds','bloom_seconds','taste']
  saved=self.http.put('/profile',json={'brew_method':'filter','equipment_preset':'standard_pour_over','equipment_name':'V60','tracked_fields':fields,'revision':default['revision']})
  self.assertEqual(saved.status_code,200)
  current=saved.json()
  self.assertEqual(self.http.get('/state').json()['profile']['tracked_fields'],fields)
  self.assertEqual(self.http.put('/profile',json={**default,'equipment_name':'stale'}).status_code,409)
  self.assertEqual(self.http.put('/profile',json={**current,'tracked_fields':['dose','dose']}).status_code,422)
  coffee=self.http.post('/coffees',json={'name':'Pour-over test','brand':'Friend Roasters'}).json()
  brew=self.http.post('/shots',json={'coffee_id':coffee['id'],'water_temp_c':93,'water_g':250,'ice_g':0,'dose':15,'grind':'medium-fine','seconds':180,'bloom_seconds':40}).json()
  self.assertEqual(brew['water_g'],250)
  self.assertEqual(brew['bloom_seconds'],40)
  self.assertEqual(coffee['brand'],'Friend Roasters')
  self.assertEqual(self.http.post('/shots',json={'coffee_id':coffee['id'],'water_temp_c':101}).status_code,422)
  self.assertEqual(self.http.put('/profile',json={**default,'revision':current['revision']}).status_code,200)
 def test_archived_coffee_leaves_chat_context_but_keeps_history(self):
  import json
  from src.main import chat_prompt
  coffee=self.http.post('/coffees',json={'name':'Archive test'}).json()
  shot=self.http.post('/shots',json={'coffee_id':coffee['id'],'taste':'favorite'}).json()
  archived=self.http.put('/coffees/'+coffee['id'],json={**coffee,'archived':True}).json()
  self.assertTrue(archived['archived'])
  self.assertTrue(next(c for c in self.http.get('/state').json()['coffees'] if c['id']==coffee['id'])['archived'])
  self.assertEqual(self.http.post('/shots',json={'coffee_id':coffee['id']}).status_code,404)
  payload=json.loads(self.http.portal.call(chat_prompt,{'account_id':'test-owner','id':'archive-test','message':'What should I buy next?','coffee_id':None}))
  self.assertFalse(any(row['id']==coffee['id'] for row in payload['current_records']['coffee_catalog']))
  self.assertFalse(any(row['id']==coffee['id'] for row in payload['current_records']['coffee_overview']))
  self.assertFalse(any(s['coffee_id']==coffee['id'] for s in payload['current_records']['recent_logged_shots']))
  scoped=json.loads(self.http.portal.call(chat_prompt,{'account_id':'test-owner','id':'archive-scoped','message':'Tell me about this one.','coffee_id':coffee['id']}))
  self.assertEqual(scoped['current_records']['selected_coffee']['id'],coffee['id'])
  restored=self.http.put('/coffees/'+coffee['id'],json={**archived,'archived':False}).json()
  self.assertFalse(restored['archived'])
  self.assertEqual(self.http.post('/shots',json={'coffee_id':coffee['id']}).status_code,200)
 def test_new_bag_or_thaw_carries_the_open_plan_and_comparison(self):
  bean=self.http.post('/beans',json={'name':'Carry plan beans'}).json()
  bag=self.http.post('/coffees',json={'name':bean['name'],'bean_id':bean['id'],'roast_date':'2026-09-01','freeze_date':'2026-09-02'}).json()
  plan=self.http.post('/shots',json={'coffee_id':bag['id'],'status':'planned','dose':18}).json()
  job={'account_id':'test-owner','id':'carry-job','coffee_id':bag['id'],'intent':'plan_variants','status':'complete','recipe_options':{'x':1},'plan_base':{'id':plan['id'],'revision':plan['revision']}}
  import src.main;self.http.portal.call(src.main.db.jobs.insert_one,dict(job))
  thaw=self.http.post('/coffees',json={'name':bean['name'],'bean_id':bean['id'],'source_coffee_id':bag['id'],'roast_date':'2026-09-01','freeze_date':'2026-09-02','thaw_date':'2026-09-20'}).json()
  moved=[row for row in self.http.get('/state').json()['shots'] if row['id']==plan['id']][0]
  self.assertEqual(moved['coffee_id'],thaw['id'])
  moved_job=self.http.portal.call(src.main.db.jobs.find_one,{'id':'carry-job'})
  self.assertEqual(moved_job['coffee_id'],thaw['id'])
 def test_archiving_preserves_history_without_quantity_limits(self):
  bean=self.http.post('/beans',json={'name':'Archive stock beans'}).json()
  frozen=self.http.post('/coffees',json={'name':bean['name'],'bean_id':bean['id'],'roast_date':'2026-09-01','freeze_date':'2026-09-02','bag_g':250,'frozen_g':250}).json()
  batch=self.http.post('/coffees',json={'name':bean['name'],'bean_id':bean['id'],'roast_date':'2026-09-01','freeze_date':'2026-09-02','source_coffee_id':frozen['id'],'thaw_date':'2026-09-20','portion_g':125}).json()
  for _ in range(9): self.assertEqual(self.http.post('/shots',json={'coffee_id':batch['id'],'dose':14.5,'date':'2026-09-21'}).status_code,200)
  bag=self.http.post('/coffees',json={'name':bean['name'],'bean_id':bean['id'],'roast_date':'2026-09-01','bag_g':250}).json()
  consumed=self.http.post('/coffees',json={'name':bean['name'],'bean_id':bean['id'],'roast_date':'2026-09-01','source_coffee_id':bag['id'],'thaw_date':'2026-09-20','portion_g':125}).json()
  for _ in range(9): self.assertEqual(self.http.post('/shots',json={'coffee_id':bag['id'],'dose':14.5,'date':'2026-09-21'}).status_code,200)
  for row in (batch,consumed):
   current=next(c for c in self.http.get('/state').json()['coffees'] if c['id']==row['id'])
   archived=self.http.put('/coffees/'+row['id'],json={**current,'archived':True})
   self.assertEqual(archived.status_code,200,archived.text)
   restored=self.http.put('/coffees/'+row['id'],json={**current,'archived':False,'revision':archived.json()['revision']})
   self.assertEqual(restored.status_code,200,restored.text)
  # Dates still cannot move past existing logged shots.
  current=next(c for c in self.http.get('/state').json()['coffees'] if c['id']==batch['id'])
  self.assertEqual(self.http.put('/coffees/'+batch['id'],json={**current,'portion_g':125,'thaw_date':'2026-09-25'}).status_code,422)
 def test_dated_shots_are_returned_newest_first_before_unknown_dates(self):
  older=self.http.post('/shots',json={'coffee_id':'coffee-1','date':'2026-09-01','dose':14}).json()
  newer=self.http.post('/shots',json={'coffee_id':'coffee-1','date':'2026-09-08T10:00:00+00:00','dose':14}).json()
  rows=self.http.get('/state').json()['shots']
  ids=[row['id'] for row in rows]
  self.assertLess(ids.index(newer['id']),ids.index(older['id']))
  self.assertLess(ids.index(newer['id']),ids.index('import-5'))
  self.assertLess(ids.index('import-5'),ids.index(older['id']))
 def test_production_rejects_anonymous_and_other_accounts(self):
  from unittest.mock import patch, AsyncMock
  from types import SimpleNamespace
  with patch('src.main.REQUIRE_AUTH',True),patch('src.main.OWNER_SUB','owner'):
   self.assertEqual(self.http.get('/state',headers={'Authorization':''}).status_code,401)
   self.assertEqual(self.http.post('/chat',headers={'Authorization':''},json={'id':'unauthorized','message':'test'}).status_code,401)
   with patch('src.main.verify_privy_access_token',AsyncMock(return_value=SimpleNamespace(user_id='other'))):
    self.assertEqual(self.http.get('/state',headers={'Authorization':'Bearer test'}).status_code,403)
   with patch('src.main.verify_privy_access_token',AsyncMock(return_value=SimpleNamespace(user_id='owner'))):
    self.assertEqual(self.http.get('/state',headers={'Authorization':'Bearer test'}).status_code,200)
 def test_device_cookie_resolves_to_the_same_identity_and_stores_only_a_hash(self):
  import hashlib
  from datetime import datetime, timedelta, timezone
  from pymongo import MongoClient
  anonymous={'Authorization':''}
  self.assertEqual(self.http.get('/device/me',headers=anonymous).status_code,401)
  self.assertEqual(self.http.post('/device/session',headers=anonymous).status_code,401)
  from unittest.mock import patch
  with patch.dict(os.environ,{'COFFEE_COOKIE_DOMAIN':'ezcoffee.space'}):
   minted=self.http.post('/device/session')
  self.assertEqual(minted.status_code,200)
  header=minted.headers['set-cookie']
  self.assertIn('Domain=ezcoffee.space',header)
  token=header.split(';')[0].split('=',1)[1]
  for attribute in ('HttpOnly','Secure','SameSite=lax','Max-Age=7776000'):
   self.assertIn(attribute,header)
  cookie={'Authorization':'','Cookie':'coffee_device='+token}
  self.assertEqual(self.http.get('/state',headers=cookie).status_code,200)
  me=self.http.get('/device/me',headers=cookie)
  self.assertEqual(me.json()['account_id'],'test-owner')
  self.assertIn('Max-Age=7776000',me.headers['set-cookie'])
  with MongoClient(os.environ['MONGO_URL']) as mongo:
   sessions=mongo[os.environ['MONGO_DB']].device_sessions
   row=sessions.find_one({'token_hash':hashlib.sha256(token.encode()).hexdigest()})
   self.assertIsNotNone(row)
   self.assertNotIn(token,str(row))
   sessions.update_one({'_id':row['_id']},{'$set':{'expires_at':datetime.now(timezone.utc)-timedelta(seconds=1)}})
   self.assertEqual(self.http.get('/state',headers=cookie).status_code,401)
   sessions.update_one({'_id':row['_id']},{'$set':{'expires_at':datetime.now(timezone.utc)+timedelta(days=1)}})
  self.assertEqual(self.http.get('/state',headers=cookie).status_code,200)
  self.assertEqual(self.http.delete('/device/session',headers=cookie).status_code,200)
  self.assertEqual(self.http.get('/state',headers=cookie).status_code,401)
 def test_openrouter_chat_uses_bounded_account_context(self):
  import json
  from pymongo import MongoClient
  from unittest.mock import AsyncMock, patch
  from src.main import run_chat
  from src.services.bridge import BridgeReply
  database=MongoClient(os.getenv('MONGO_URL','mongodb://127.0.0.1:27019'))[os.environ['MONGO_DB']]
  job={'account_id':'test-owner','id':'bridge-contract','message':'What should I change next?','coffee_id':'coffee-1','shot_date':'2026-09-15','status':'queued','created_at':'2026-09-15T00:00:00+00:00','receipts':[]}
  database.jobs.insert_one(job)
  database.messages.insert_many([
   {'account_id':'test-owner','id':'same-coffee-user','coffee_id':'coffee-1','role':'user','text':'Earlier note for this coffee.'},
   {'account_id':'test-owner','id':'other-coffee-user','coffee_id':'coffee-2','role':'user','text':'Do not leak this other coffee.'},
   {'account_id':'test-owner','id':job['id']+'-user','coffee_id':'coffee-1','role':'user','text':job['message']},
  ])
  reply=AsyncMock(return_value=BridgeReply(text='Try one small grind adjustment.',actions=[]))
  with patch('src.main.bridge_reply',reply):
   self.http.portal.call(run_chat,job)
  prompt,history=reply.await_args.args
  context=json.loads(prompt)
  self.assertEqual(context['current_records']['selected_coffee']['id'],'coffee-1')
  self.assertIn('coffee_overview',context['current_records'])
  self.assertIn('equipment_context',context['current_records'])
  self.assertIn('tracked_fields',context['current_records']['equipment_context'])
  self.assertIn('defaults',context['current_records']['equipment_context'])
  self.assertEqual(context['current_records']['scope'],'selected coffee plus bounded all-coffee overview')
  self.assertNotIn('account_id',prompt)
  self.assertEqual([message['text'] for message in history],['Earlier note for this coffee.'])
  saved=database.messages.find_one({'account_id':'test-owner','id':job['id']+'-assistant'})
  self.assertEqual(saved['text'],'Try one small grind adjustment.')
  self.assertEqual(saved['coffee_id'],'coffee-1')
  self.assertEqual(database.jobs.find_one({'account_id':'test-owner','id':job['id']})['status'],'complete')
  database.client.close()
 def test_rejected_openrouter_action_preserves_records_and_reports_the_right_retry(self):
  from pymongo import MongoClient
  from unittest.mock import AsyncMock, patch
  from src.main import CHAT_ACTION_REJECTED, run_chat, state_for
  from src.services.bridge import BridgeReply
  database=MongoClient(os.getenv('MONGO_URL','mongodb://127.0.0.1:27019'))[os.environ['MONGO_DB']]
  job={'account_id':'test-owner','id':'rejected-bridge-action','message':'Save this change.','coffee_id':'coffee-1','shot_date':'2026-09-15','status':'queued','created_at':'2026-09-15T00:00:00+00:00','receipts':[]}
  database.jobs.insert_one(job)
  database.messages.insert_one({'account_id':'test-owner','id':job['id']+'-user','coffee_id':'coffee-1','role':'user','text':job['message']})
  reply=AsyncMock(return_value=BridgeReply(text='Saved.',actions=[{'kind':'shot','id':None,'data':{'coffee_id':'missing-coffee'}}]))
  with patch('src.main.bridge_reply',reply):
   self.http.portal.call(run_chat,job)
  failed=database.jobs.find_one({'account_id':'test-owner','id':job['id']})
  self.assertEqual(failed['status'],'failed')
  self.assertEqual(failed['error'],CHAT_ACTION_REJECTED)
  self.assertIn('HTTPException',failed['error_detail'])
  self.assertIn('Coffee not found',failed['error_detail'])
  self.assertIn('kind=shot',failed['error_detail'])
  self.assertEqual(failed['receipts'],[])
  state=self.http.portal.call(state_for,'test-owner')
  sent=next(row for row in state['messages'] if row['id']==job['id']+'-user')
  self.assertTrue(sent['failed'])
  self.assertFalse(sent['retryable'])
  message=next(row for row in state['messages'] if row['id']==job['id']+'-assistant-failed')
  self.assertIn('saved coffees and shots were left unchanged',message['text'])
  self.assertFalse(message['retryable'])
  database.client.close()
 def test_invented_plan_id_creates_the_planned_shot(self):
  from pymongo import MongoClient
  from unittest.mock import AsyncMock, patch
  from src.main import run_chat
  from src.services.bridge import BridgeReply
  database=MongoClient(os.getenv('MONGO_URL','mongodb://127.0.0.1:27019'))[os.environ['MONGO_DB']]
  job={'account_id':'test-owner','id':'invented-plan-create','message':'first shot','coffee_id':'coffee-3','shot_date':'2026-09-21','status':'queued','created_at':'2026-09-21T00:00:00+00:00','receipts':[],'retry_count':0,'action_attempted':False}
  database.jobs.insert_one(job)
  database.messages.insert_one({'account_id':'test-owner','id':job['id']+'-user','coffee_id':'coffee-3','role':'user','text':job['message']})
  action={'kind':'shot','id':'planned-next-shot','data':{'coffee_id':'coffee-3','revision':0,'status':'planned','dose':14.5,'grind':'9'}}
  reply=AsyncMock(return_value=BridgeReply(text='Plan saved.',actions=[action]))
  with patch('src.main.bridge_reply',reply):
   self.http.portal.call(run_chat,job)
  done=database.jobs.find_one({'account_id':'test-owner','id':job['id']})
  self.assertEqual(done['status'],'complete')
  self.assertEqual(len(done['receipts']),1)
  saved=done['receipts'][0]['record']
  self.assertNotEqual(saved['id'],'planned-next-shot')
  self.assertEqual((saved['coffee_id'],saved['status'],saved['grind'],saved['dose'],saved['revision']),('coffee-3','planned','9',14.5,1))
  self.assertEqual(database.shots.count_documents({'account_id':'test-owner','coffee_id':'coffee-3','status':'planned','deleted_at':{'$exists':False}}),1)
  message=database.messages.find_one({'account_id':'test-owner','id':job['id']+'-assistant'})
  self.assertEqual(message['text'],'Plan saved.')
  database.client.close()
 def test_invented_plan_id_resyncs_the_existing_plan(self):
  from pymongo import MongoClient
  from unittest.mock import AsyncMock, patch
  from src.main import run_chat
  from src.services.bridge import BridgeReply
  database=MongoClient(os.getenv('MONGO_URL','mongodb://127.0.0.1:27019'))[os.environ['MONGO_DB']]
  plan=self.http.post('/shots',json={'coffee_id':'coffee-4','status':'planned','dose':14.5,'grind':'9'}).json()
  job={'account_id':'test-owner','id':'invented-plan-resync','message':'Plan my next shot for this coffee.','coffee_id':'coffee-4','shot_date':'2026-09-21','status':'queued','created_at':'2026-09-21T00:00:00+00:00','receipts':[],'retry_count':0,'action_attempted':False}
  database.jobs.insert_one(job)
  database.messages.insert_one({'account_id':'test-owner','id':job['id']+'-user','coffee_id':'coffee-4','role':'user','text':job['message']})
  action={'kind':'shot','id':'shot-1','data':{'coffee_id':'coffee-4','revision':0,'status':'planned','grind':'8'}}
  reply=AsyncMock(return_value=BridgeReply(text='Updated the plan.',actions=[action]))
  with patch('src.main.bridge_reply',reply):
   self.http.portal.call(run_chat,job)
  done=database.jobs.find_one({'account_id':'test-owner','id':job['id']})
  self.assertEqual(done['status'],'complete')
  saved=done['receipts'][0]['record']
  self.assertEqual(saved['id'],plan['id'])
  self.assertEqual((saved['grind'],saved['dose']),('8',14.5))
  self.assertEqual(saved['status'],'planned')
  self.assertEqual(database.shots.count_documents({'account_id':'test-owner','coffee_id':'coffee-4','status':'planned','deleted_at':{'$exists':False}}),1)
  database.client.close()
 def test_unknown_shot_id_without_plan_status_is_still_rejected(self):
  from pymongo import MongoClient
  from unittest.mock import AsyncMock, patch
  from src.main import CHAT_ACTION_REJECTED, run_chat
  from src.services.bridge import BridgeReply
  database=MongoClient(os.getenv('MONGO_URL','mongodb://127.0.0.1:27019'))[os.environ['MONGO_DB']]
  job={'account_id':'test-owner','id':'invented-logged-id','message':'That shot was nice.','coffee_id':'coffee-5','shot_date':'2026-09-21','status':'queued','created_at':'2026-09-21T00:00:00+00:00','receipts':[],'retry_count':0,'action_attempted':False}
  database.jobs.insert_one(job)
  database.messages.insert_one({'account_id':'test-owner','id':job['id']+'-user','coffee_id':'coffee-5','role':'user','text':job['message']})
  action={'kind':'shot','id':'shot-1','data':{'coffee_id':'coffee-5','revision':1,'taste':'nice'}}
  reply=AsyncMock(return_value=BridgeReply(text='Logged.',actions=[action]))
  with patch('src.main.bridge_reply',reply):
   self.http.portal.call(run_chat,job)
  failed=database.jobs.find_one({'account_id':'test-owner','id':job['id']})
  self.assertEqual(failed['status'],'failed')
  self.assertEqual(failed['error'],CHAT_ACTION_REJECTED)
  self.assertIn('id=shot-1: 404: Record not found',failed['error_detail'])
  self.assertEqual(failed['receipts'],[])
  self.assertEqual(database.shots.count_documents({'account_id':'test-owner','coffee_id':'coffee-5','deleted_at':{'$exists':False}}),0)
  database.client.close()
 def test_openrouter_failure_records_provider_and_stage(self):
  from pymongo import MongoClient
  from unittest.mock import AsyncMock, patch
  from src.main import run_chat
  from src.services.bridge import BridgeError
  database=MongoClient(os.getenv('MONGO_URL','mongodb://127.0.0.1:27019'))[os.environ['MONGO_DB']]
  job={'account_id':'test-owner','id':'bridge-provider-failure','message':'What should I change?','coffee_id':'coffee-1','shot_date':'2026-09-15','status':'queued','created_at':'2026-09-15T00:00:00+00:00','receipts':[]}
  database.jobs.insert_one(job)
  database.messages.insert_one({'account_id':'test-owner','id':job['id']+'-user','coffee_id':'coffee-1','role':'user','text':job['message']})
  reply=AsyncMock(side_effect=BridgeError('Bridge returned invalid structured output.',code='invalid_structured_output',provider='Parasail',finish_reason='stop',stage='parse'))
  with patch('src.main.bridge_reply',reply):
   self.http.portal.call(run_chat,job)
  failed=database.jobs.find_one({'account_id':'test-owner','id':job['id']})
  self.assertEqual(failed['status'],'failed')
  self.assertEqual(failed['error_code'],'invalid_structured_output')
  self.assertEqual(failed['response_provider'],'Parasail')
  self.assertEqual(failed['finish_reason'],'stop')
  self.assertIn('stage=parse',failed['error_detail'])
  database.client.close()
 def test_failed_chat_reply_names_the_stored_cause_without_free_text(self):
  from pymongo import MongoClient
  from src.main import state_for
  database=MongoClient(os.getenv('MONGO_URL','mongodb://127.0.0.1:27019'))[os.environ['MONGO_DB']]
  coffee_id=self.http.post('/coffees',json={'name':'Failure cause test'}).json()['id']
  rows=[('cause-provider',{'error_code':'provider_error','provider_status':404,'error_detail':'BridgeError code=provider_error status=404 id=secret-record'}),
        ('cause-restart',{'error_code':'api_restart'}),
        ('cause-output',{'error_code':'output_truncated','response_provider':'Parasail','finish_reason':'length'}),
        ('cause-unknown',{})]
  for job_id,fields in rows:
   database.jobs.insert_one({'account_id':'test-owner','id':job_id,'message':'Why?','coffee_id':coffee_id,'status':'failed','created_at':'2026-09-15T00:00:00+00:00','receipts':[],'error':'Coffee chat is temporarily unavailable. Please try again.',**fields})
   database.messages.insert_one({'account_id':'test-owner','id':job_id+'-user','coffee_id':coffee_id,'role':'user','text':'Why?'})
  messages={row['id']:row for row in self.http.portal.call(state_for,'test-owner')['messages']}
  self.assertEqual(messages['cause-provider-assistant-failed']['reason'],'provider_error · HTTP 404')
  self.assertEqual(messages['cause-restart-assistant-failed']['reason'],'api_restart')
  self.assertEqual(messages['cause-output-assistant-failed']['reason'],'output_truncated · Parasail · length')
  self.assertNotIn('reason',messages['cause-unknown-assistant-failed'])
  self.assertNotIn('secret-record',str(messages))
 def test_failed_chat_retry_reuses_the_original_message_and_is_bounded(self):
  from pymongo import MongoClient
  from unittest.mock import AsyncMock, patch
  from src.main import CHAT_RETRY_LIMIT, BridgeSettings, state_for
  database=MongoClient(os.getenv('MONGO_URL','mongodb://127.0.0.1:27019'))[os.environ['MONGO_DB']]
  job_id='retryable-chat'
  database.jobs.insert_one({'account_id':'test-owner','id':job_id,'message':'Try again.','coffee_id':'coffee-1','shot_date':'2026-09-15','status':'failed','created_at':'2026-09-15T00:00:00+00:00','receipts':[],'retry_count':0,'action_attempted':False,'error':'Coffee chat is temporarily unavailable. Please try again.'})
  database.messages.insert_one({'account_id':'test-owner','id':job_id+'-user','coffee_id':'coffee-1','role':'user','text':'Try again.'})
  state=self.http.portal.call(state_for,'test-owner')
  sent=next(row for row in state['messages'] if row['id']==job_id+'-user')
  self.assertTrue(sent['failed'])
  self.assertTrue(sent['retryable'])
  failed=next(row for row in state['messages'] if row['id']==job_id+'-assistant-failed')
  self.assertTrue(failed['failed'])
  self.assertFalse(failed['retryable'])
  with patch('src.main.run_chat',new=AsyncMock()) as run:
   response=self.http.post('/chat/'+job_id+'/retry')
   self.http.portal.call(asyncio.sleep,0)
   self.assertEqual(response.status_code,200)
   self.assertEqual(response.json()['retry_count'],1)
   run.assert_awaited_once()
  updated=database.jobs.find_one({'account_id':'test-owner','id':job_id})
  self.assertEqual(updated['status'],'queued')
  self.assertEqual(updated['retry_count'],1)
  self.assertEqual(database.messages.count_documents({'account_id':'test-owner','id':job_id+'-user'}),1)
  database.jobs.update_one({'account_id':'test-owner','id':job_id},{'$set':{'status':'failed','retry_count':CHAT_RETRY_LIMIT,'error':'Coffee chat is temporarily unavailable. Please try again.'}})
  limited=self.http.post('/chat/'+job_id+'/retry')
  self.assertEqual(limited.status_code,409)
  # A job exhausted its retries on the old default level. The same message
  # can be retried at the new level without duplicating the user turn.
  database.jobs.update_one({'account_id':'test-owner','id':job_id},{'$set':{'reasoning_effort':'medium'}})
  with patch('src.main.BridgeSettings.from_env',return_value=BridgeSettings('test','http://bridge/v1','high')),patch('src.main.run_chat',new=AsyncMock()) as run:
   state=self.http.portal.call(state_for,'test-owner')
   self.assertTrue(next(row for row in state['messages'] if row['id']==job_id+'-user')['retryable'])
   response=self.http.post('/chat/'+job_id+'/retry')
   self.http.portal.call(asyncio.sleep,0)
   self.assertEqual(response.status_code,200)
   self.assertEqual(response.json()['retry_count'],1)
   self.assertEqual(run.await_args.args[0]['reasoning_effort'],'high')
   self.assertEqual(database.messages.count_documents({'account_id':'test-owner','id':job_id+'-user'}),1)
  database.jobs.update_one({'account_id':'test-owner','id':job_id},{'$set':{'status':'failed','reasoning_effort':'low','bridge_overrides':{'reasoning_effort':'low'},'retry_count':CHAT_RETRY_LIMIT}})
  with patch('src.main.BridgeSettings.from_env',return_value=BridgeSettings('test','http://bridge/v1','high')):
   self.assertEqual(self.http.post('/chat/'+job_id+'/retry').status_code,409)
  database.messages.delete_many({'account_id':'test-owner','id':{'$in':[job_id+'-user',job_id+'-assistant']}})
  database.jobs.delete_one({'account_id':'test-owner','id':job_id})
  database.client.close()
 def test_plan_sync_failure_reports_its_own_retryable_notice(self):
  from pymongo import MongoClient
  from src.main import PLAN_SYNC_MESSAGE, state_for
  database=MongoClient(os.getenv('MONGO_URL','mongodb://127.0.0.1:27019'))[os.environ['MONGO_DB']]
  job_id='plan-sync-chat'
  database.jobs.insert_one({'account_id':'test-owner','id':job_id,'message':'What next?','coffee_id':'coffee-1','shot_date':'2026-09-15','status':'failed','created_at':'2026-09-15T00:00:00+00:00','receipts':[],'retry_count':0,'action_attempted':False,'error':PLAN_SYNC_MESSAGE})
  database.messages.insert_one({'account_id':'test-owner','id':job_id+'-user','coffee_id':'coffee-1','role':'user','text':'What next?'})
  state=self.http.portal.call(state_for,'test-owner')
  sent=next(row for row in state['messages'] if row['id']==job_id+'-user')
  self.assertTrue(sent['failed'])
  self.assertTrue(sent['retryable'])
  notice=next(row for row in state['messages'] if row['id']==job_id+'-assistant-failed')
  self.assertIn("didn't save it to your planned shot",notice['text'])
  self.assertFalse(notice['retryable'])
  database.messages.delete_many({'account_id':'test-owner','id':{'$in':[job_id+'-user',job_id+'-assistant']}})
  database.jobs.delete_one({'account_id':'test-owner','id':job_id})
  database.client.close()
 def test_chat_context_carries_cross_coffee_dial_in_evidence(self):
  import json
  from src.main import chat_prompt
  coffee=self.http.post('/coffees',json={'name':'Dial-in target','roast_date':'2026-09-01'}).json()
  other=self.http.post('/coffees',json={'name':'Reference bean','roast_date':'2026-08-25'}).json()
  self.http.post('/shots',json={'coffee_id':coffee['id'],'date':'2026-09-01','dose':18,'grind':'5.2','target_yield_g':36,'yield_g':37,'water_temp_c':93,'outcome':'good','rating':5})
  self.http.post('/shots',json={'coffee_id':coffee['id'],'date':'2026-09-02','dose':18,'grind':'5.0','stop_yield_g':34,'yield_g':36,'water_temp_c':93,'taste_balance':'sour','outcome':'adjust'})
  self.http.post('/shots',json={'coffee_id':coffee['id'],'date':'2026-09-03','dose':18,'grind':'4.9','yield_g':36,'water_temp_c':93,'taste_balance':'sour','outcome':'adjust'})
  self.http.post('/shots',json={'coffee_id':other['id'],'date':'2026-09-04','dose':16,'grind':'4.5','target_yield_g':32,'yield_g':32,'water_temp_c':94,'outcome':'good','rating':5,'reference':True})
  from pymongo import MongoClient
  with MongoClient(os.environ['MONGO_URL']) as mongo:
   mongo[os.environ['MONGO_DB']].messages.insert_one({'account_id':'test-owner','id':'dial-owner-increment','coffee_id':coffee['id'],'role':'user','text':'My practical grind increment is 0.1 steps.'})
  payload=json.loads(self.http.portal.call(chat_prompt,{'account_id':'test-owner','id':'dial','message':'Plan my next shot for this coffee.','coffee_id':coffee['id']}))
  records=payload['current_records']
  # Each change is measured against the previous shot and reports the taste result.
  self.assertEqual(records['shot_deltas'][0]['changes']['grind'],'5.0→4.9')
  self.assertEqual(records['shot_deltas'][0]['taste_balance'],'sour')
  # The next test anchors on the good shot's recipe, not the newest failed one.
  self.assertEqual(records['best_shot_for_coffee']['grind'],'5.2')
  # A sour report earns a decisive two-step grind candidate from that anchor.
  self.assertEqual(records['next_shot_candidates']['finer_2']['plan']['grind'],'5.0')
  # A working recipe from another coffee is offered as a starting point, but
  # only its settings travel: dose and targets stay this coffee's.
  borrowed=records['next_shot_candidates']['reference_0']['plan']
  self.assertEqual(borrowed['coffee_id'],coffee['id'])
  self.assertEqual(borrowed['grind'],'4.5')
  self.assertEqual(borrowed['dose'],18)
  self.assertEqual(borrowed['target_yield_g'],36)
  self.assertIn('Reference bean',records['next_shot_candidates']['reference_0']['label'])
  # Derived facts and roast age travel with each shot and reference.
  self.assertEqual(records['recent_logged_shots'][1]['facts']['drip_g'],2)
  self.assertEqual(records['shot_deltas'][1]['choked'],False)
  self.assertEqual(records['reference_shots'][0]['reference'],True)
  self.assertEqual(records['reference_shots'][0]['facts']['ratio'],'1:2.00')
  self.assertIsInstance(records['reference_shots'][0]['roast_age_days'],int)
  self.assertIsInstance(records['selected_coffee']['roast_age_days'],int)
  self.assertIn(records['selected_coffee']['roast_window'].split(' ·')[0],('resting','optimal','past peak'))
  # The whole attempt arc is summarized: two failures since the good anchor.
  self.assertEqual(records['dial_in_summary']['attempts_since_last_success'],2)
  self.assertFalse(records['dial_in_summary']['unresolved'])
  self.assertEqual([trial['grind'] for trial in records['dial_in_summary']['grind_trials']],['4.9','5.0','5.2'])
  self.assertIn('paper',records['reference_shots'][0])
  self.assertIn('other-coffee references',payload['dial_in_guidance'])
  self.assertIn('same_bean_history',payload['dial_in_guidance'])
  self.http.delete('/coffees/'+coffee['id']+'?revision=1')
  self.http.delete('/coffees/'+other['id']+'?revision=1')
 def test_next_shot_candidates_do_not_invert_target_range_from_a_short_measured_yield(self):
  from src.main import next_shot_candidates
  candidates=next_shot_candidates({'coffee_id':'coffee-1','target_yield_g':31,'stop_yield_g':29,'yield_g':30.6,'grind':'8.0'})
  for candidate in candidates.values():
   plan=candidate['plan']
   self.assertTrue(plan['target_yield_max_g'] is None or plan['target_yield_max_g']>=plan['target_yield_g'])
 def test_next_shot_candidates_never_repeat_an_outright_failure(self):
  from src.main import next_shot_candidates, roast_age_from, shot_facts
  # Imported logbooks carry "5 August 2026"; app-created records use ISO.
  self.assertIsInstance(roast_age_from('5 August 2026'),int)
  self.assertIsInstance(roast_age_from('2026-08-25'),int)
  self.assertIsNone(roast_age_from(''))
  self.assertIsNone(roast_age_from('August 2026'))
  # Legacy rows encode choking in outcome while the boolean stays false.
  self.assertTrue(shot_facts({'outcome':'choked'})['choked'])
  self.assertFalse(shot_facts({'outcome':'adjust'})['choked'])
  facts=shot_facts({'dose':18,'yield_g':36,'stop_yield_g':34,'seconds':30,'taste_balance':'sour'})
  self.assertEqual((facts['drip_g'],facts['ratio'],facts['flow_g_s'],facts['evidence']),(2,'1:2.00',1.2,'taste'))
  self.assertEqual(shot_facts({'outcome':'unrated','dose':18})['evidence'],'settings')
  self.assertEqual(shot_facts({})['evidence'],'none')
  for outcome in ('bad','choked'):
   candidates=next_shot_candidates({'coffee_id':'coffee-1','grind':'5.0','outcome':outcome},constraints={'grind_step':.5})
   self.assertNotIn('repeat',candidates)
   self.assertIn('finer',candidates)
  self.assertIn('repeat',next_shot_candidates({'coffee_id':'coffee-1','grind':'5.0','outcome':'adjust'}))
 def test_openrouter_actions_use_canonical_account_scoped_writes(self):
  from fastapi import HTTPException
  from pymongo import MongoClient
  from src.main import apply_inference_action
  database=MongoClient(os.getenv('MONGO_URL','mongodb://127.0.0.1:27019'))[os.environ['MONGO_DB']]
  job={'account_id':'test-owner','id':'bridge-write','shot_date':'2026-09-15'}
  database.jobs.insert_one({**job,'status':'running','receipts':[]})
  coffee=self.http.portal.call(apply_inference_action,job,{'kind':'coffee','id':None,'data':{'name':'AI coffee','brand':'Test roaster'}})
  updated_coffee=self.http.portal.call(apply_inference_action,job,{'kind':'coffee','id':coffee['id'],'data':{'revision':coffee['revision'],'name':'Updated AI coffee'}})
  self.assertEqual(updated_coffee['brand'],'Test roaster')
  row=self.http.portal.call(apply_inference_action,job,{'kind':'shot','id':None,'data':{'coffee_id':'coffee-1','dose':14,'taste':'sweet'}})
  self.assertEqual(row['date'],'2026-09-15')
  self.assertEqual(database.shots.find_one({'account_id':'test-owner','id':row['id']})['taste'],'sweet')
  updated=self.http.portal.call(apply_inference_action,job,{'kind':'shot','id':row['id'],'data':{'revision':row['revision'],'taste':'sweeter'}})
  self.assertEqual(updated['dose'],14)
  self.assertEqual(updated['taste'],'sweeter')
  with self.assertRaises(HTTPException):
   self.http.portal.call(apply_inference_action,job,{'kind':'shot','id':row['id'],'data':{'coffee_id':'coffee-1','revision':0,'taste':'stale'}})
  database.coffees.insert_one({'account_id':'another-account','id':'private-coffee','name':'Private','revision':1})
  with self.assertRaises(HTTPException):
   self.http.portal.call(apply_inference_action,job,{'kind':'coffee','id':'private-coffee','data':{'revision':1,'name':'Stolen'}})
  receipts=database.jobs.find_one({'account_id':'test-owner','id':job['id']})['receipts']
  self.assertEqual([receipt['kind'] for receipt in receipts],['coffee','coffee','shot','shot'])
  database.client.close()
 def test_openrouter_action_repair_tolerates_model_slips(self):
  from fastapi import HTTPException
  from pymongo import MongoClient
  from src.main import apply_inference_action
  database=MongoClient(os.getenv('MONGO_URL','mongodb://127.0.0.1:27019'))[os.environ['MONGO_DB']]
  job={'account_id':'test-owner','id':'bridge-repair','shot_date':'2026-09-15','coffee_id':'coffee-1'}
  database.jobs.insert_one({**job,'status':'running','receipts':[]})
  row=self.http.portal.call(apply_inference_action,job,{'kind':'shot','id':None,'data':{'coffee_id':'coffee-1','dose':14,'taste':'repair base'}})
  # Missing revision is filled from the current record instead of 409.
  repaired=self.http.portal.call(apply_inference_action,job,{'kind':'shot','id':row['id'],'data':{'taste':'repaired without revision'}})
  self.assertEqual(repaired['taste'],'repaired without revision')
  self.assertEqual(repaired['dose'],14)
  # String revisions coerce; unknown fields (ratio, id) are dropped, not rejected.
  coerced=self.http.portal.call(apply_inference_action,job,{'kind':'shot','id':row['id'],'data':{'revision':str(repaired['revision']),'taste':'repaired types','ratio':'1:2.00','id':'ignored'}})
  self.assertEqual(coerced['taste'],'repaired types')
  # An explicitly wrong revision still rejects stale edits.
  with self.assertRaises(HTTPException):
   self.http.portal.call(apply_inference_action,job,{'kind':'shot','id':row['id'],'data':{'revision':0,'taste':'stale'}})
  # Creates reset a stray revision, fill coffee_id from the job, drop an
  # inverted target max, and coerce "5"/5.0 ratings.
  created=self.http.portal.call(apply_inference_action,job,{'kind':'shot','id':None,'data':{'revision':1,'dose':15,'target_yield_g':30,'target_yield_max_g':20,'rating':'5'}})
  self.assertEqual((created['coffee_id'],created['revision'],created['rating']),('coffee-1',1,5))
  self.assertIsNone(created['target_yield_max_g'])
  self.assertEqual(created['target_yield_g'],30)
  half_rated=self.http.portal.call(apply_inference_action,job,{'kind':'shot','id':created['id'],'data':{'revision':created['revision'],'rating':'3.5'}})
  self.assertEqual(half_rated['rating'],3.5)
  database.client.close()
 def test_hosted_accounts_are_isolated(self):
  from unittest.mock import patch
  from types import SimpleNamespace
  async def verify(token): return SimpleNamespace(user_id=token)
  headers_a={'Authorization':'Bearer user-a'}
  headers_b={'Authorization':'Bearer user-b'}
  with patch('src.main.APP_MODE','hosted'),patch('src.main.verify_privy_access_token',verify):
   coffee=self.http.post('/coffees',headers=headers_a,json={'name':'Only A'}).json()
   shot=self.http.post('/shots',headers=headers_a,json={'coffee_id':coffee['id'],'dose':18}).json()
   saved=self.http.put('/profile',headers=headers_a,json={'brew_method':'filter','equipment_preset':'standard_pour_over','equipment_name':'A brewer','tracked_fields':['dose','water_g'],'revision':0})
   self.assertEqual(saved.status_code,200)
   state_b=self.http.get('/state',headers=headers_b).json()
   self.assertFalse(any(row['id']==coffee['id'] for row in state_b['coffees']))
   self.assertFalse(any(row['id']==shot['id'] for row in state_b['shots']))
   self.assertEqual(state_b['profile']['equipment_name'],'')
   self.assertEqual(self.http.put('/coffees/'+coffee['id'],headers=headers_b,json={**coffee,'revision':coffee['revision'],'name':'Stolen'}).status_code,409)
   self.assertEqual(self.http.delete('/shots/'+shot['id']+'?revision=1',headers=headers_b).status_code,409)
   self.assertEqual(self.http.post('/shots',headers=headers_b,json={'coffee_id':coffee['id'],'dose':18}).status_code,404)
   state_a=self.http.get('/state',headers=headers_a).json()
   self.assertEqual(next(row for row in state_a['coffees'] if row['id']==coffee['id'])['name'],'Only A')
   self.assertTrue(any(row['id']==shot['id'] for row in state_a['shots']))
 def test_selfhost_profile_exposes_shots_without_chat(self):
  from unittest.mock import patch
  with patch('src.main.AI_ENABLED',False),patch('src.main.REQUIRE_AUTH',False):
   state=self.http.get('/state').json()
   self.assertEqual(state['messages'],[])
   self.assertIsNone(state['active_job'])
   self.assertEqual(state['capabilities'],{'chat':False,'plan_variants':False,'auth':False,'app_mode':'personal'})
   self.assertEqual(self.http.post('/chat',json={'id':'disabled','message':'test'}).status_code,404)
 def test_delete_revision_and_coffee_history(self):
  coffee=self.http.post('/coffees',json={'name':'Deletion test'}).json()
  shot=self.http.post('/shots',json={'coffee_id':coffee['id'],'dose':14}).json()
  self.assertEqual(self.http.delete('/shots/'+shot['id']+'?revision=99').status_code,409)
  self.assertEqual(self.http.delete('/shots/'+shot['id']+'?revision=1').status_code,200)
  self.assertEqual(self.http.put('/shots/'+shot['id'],json={**shot,'revision':2,'taste':'resurrect'}).status_code,409)
  other=self.http.post('/shots',json={'coffee_id':coffee['id'],'dose':14}).json()
  self.assertEqual(self.http.delete('/coffees/'+coffee['id']+'?revision=1').status_code,200)
  state=self.http.get('/state').json()
  self.assertFalse(any(c['id']==coffee['id'] for c in state['coffees']))
  self.assertFalse(any(s['coffee_id']==coffee['id'] for s in state['shots']))
  self.assertEqual(self.http.post('/shots',json={'coffee_id':coffee['id']}).status_code,404)
  from unittest.mock import patch
  with patch('src.main.REQUIRE_AUTH',True),patch('src.main.OWNER_SUB','owner'):
   self.assertEqual(self.http.delete('/shots/'+other['id']+'?revision=1',headers={'Authorization':''}).status_code,401)

 def test_generate_recovers_empty_reply_and_regenerates_one_plan(self):
  import json, httpx
  from pymongo import MongoClient
  from unittest.mock import AsyncMock, patch
  from src.main import run_chat
  from src.services.bridge import BridgeSettings
  bag=self.http.post('/coffees',json={'name':'Inference recovery fixture','roast_date':'2026-09-20'}).json()
  with MongoClient(os.environ['MONGO_URL']) as mongo:
   database=mongo[os.environ['MONGO_DB']]
   for generation in range(2):
    calls=[]
    expected_count=generation
    def respond(request):
     payload=json.loads(request.content)
     snapshot=next(message['content'] for message in payload['messages'] if message['content'].startswith('The JSON below'))
     prompt=json.loads(snapshot.split('\n\n',1)[1])
     planned=prompt['current_records'].get('planned_next_shot')
     calls.append(payload)
     # The invalid response's action must never have reached Mongo.
     self.assertEqual(database.shots.count_documents({'coffee_id':bag['id'],'status':'planned'}),expected_count)
     action={'kind':'shot','id':planned['id'] if planned else None,'data_json':json.dumps({'coffee_id':bag['id'],'status':'planned','revision':planned['revision'] if planned else 0,'grind':'5.5','dose':18,'target_yield_g':36})}
     text='...' if len(calls)==1 else 'Use **5.5** grind for the next test.'
     return httpx.Response(200,json={'choices':[{'message':{'content':json.dumps({'reply':text,'actions':[action]})}}]})
    job_id='plan-recovery-'+str(generation)
    with patch('src.main.run_chat',new=AsyncMock()):
     request={'id':job_id,'message':'Plan my next shot for this coffee and save it as the planned shot.','coffee_id':bag['id'],'intent':'plan'} if generation==0 else {'id':job_id,'message':'Regenerate','coffee_id':bag['id']}
     response=self.http.post('/chat',json=request)
    self.assertEqual(response.status_code,200,response.text)
    original_client=httpx.AsyncClient
    with patch('src.services.bridge.BridgeSettings.from_env',return_value=BridgeSettings('test','https://example.invalid')),patch('src.services.bridge.httpx.AsyncClient',side_effect=lambda **kwargs:original_client(transport=httpx.MockTransport(respond),**kwargs)):
     self.http.portal.call(run_chat,database.jobs.find_one({'id':job_id}))
    completed=self.http.get('/chat/'+job_id).json()
    self.assertEqual(completed['status'],'complete',completed)
    self.assertEqual(completed['phase'],'ready')
    self.assertEqual(completed['intent'],'plan')
    self.assertEqual(len(calls),2)
    self.assertEqual(len(completed['receipts']),1)
    plan=database.shots.find_one({'coffee_id':bag['id'],'status':'planned'})
    self.assertEqual(database.shots.count_documents({'coffee_id':bag['id'],'status':'planned'}),1)
    self.assertEqual(completed['saved_plan']['id'],plan['id'])
    self.assertEqual(completed['saved_plan']['revision'],plan['revision'])
    self.assertEqual(plan['grind'],'5.5')
    self.assertEqual(plan.get('yield_g'),None)
    if generation==0: first_id=plan['id']
    else: self.assertEqual(plan['id'],first_id)

 def test_recipe_options_save_only_the_chosen_variant(self):
  import json
  from pymongo import MongoClient
  from unittest.mock import patch
  from src.services.bridge import BridgeSettings
  self._use_recipe_test_owner('paper-comparison-owner')
  bag=self.http.post('/coffees',json={'name':'Paper comparison fixture'}).json()
  coffee_id=bag['id']
  logged=self.http.post('/shots',json={'coffee_id':coffee_id,'paper':'no','grind':'5','yield_g':34}).json()
  recipe={'dose':18,'grind':'5.5','temp':'I','target_yield_g':36,'target_yield_max_g':38,
          'water_temp_c':94,'water_g':None,'ice_g':None,'bloom_seconds':None,
          'pressure':'','basket':'','puck_screen':'unknown','reason':'A finer grind adds resistance.'}
  # A live bridge reply explained a valid recipe in just over 500 characters.
  reason=("The previous no-paper shot was slightly bitter and took longer than the balanced paper shot. "
          "Try a slightly coarser grind and keep the dose and target yield fixed so the change is easy to evaluate. "
          "A coarser grind can reduce resistance and shorten contact time, which may soften the bitterness. "
          "This is a starting point based on one comparison. The next taste will show whether the new setting improves "
          "balance without making the cup thin. Repeat it if you enjoy it before adjusting temperature or yield.")
  self.assertGreater(len(reason),500)
  pair={'with_paper':recipe,'without_paper':{**recipe,'grind':'6','reason':reason}}
  with MongoClient(os.environ['MONGO_URL']) as mongo:
   database=mongo[os.environ['MONGO_DB']]
   with patch('src.services.bridge.BridgeSettings.from_env',return_value=BridgeSettings('test','https://example.invalid')):
    for index,(variant,paper,grind) in enumerate([('with_paper','yes','5.5'),('without_paper','no','6')]):
     job_id=f'paper-choices-{index}'
     result,calls=self._run_recipe_comparison(database,coffee_id,job_id,pair)
     self.assertEqual(result['status'],'complete',result)
     self.assertEqual(result['recipe_options'],pair)
     self.assertEqual(result['receipts'],[])
     self.assertEqual(result['reasoning_effort'],'medium')
     self.assertEqual(len(calls),1)
     payload=calls[0]
     self.assertNotIn('model',payload)
     schema=payload['response_format']['json_schema']
     self.assertTrue(schema['strict'])
     self.assertEqual(set(schema['schema']['required']),set(pair))
     self.assertNotIn('actions',schema['schema']['properties'])
     variant_schema=schema['schema']['$defs']['RecipeVariant']
     self.assertEqual(set(variant_schema['required']),set(recipe))
     self.assertEqual(variant_schema['properties']['dose']['anyOf'],[{'type':'number'},{'type':'null'}])
     records=json.loads(payload['messages'][-1]['content'].split('\n\n',1)[1])['current_records']
     self.assertEqual(records['shots_by_paper']['without_paper'][0]['id'],logged['id'])
     self.assertEqual(records['shots_by_paper']['with_paper'],[])
     self.assertEqual(database.shots.count_documents({'coffee_id':coffee_id,'status':'planned'}),int(index>0))
     expected={'jobId':job_id,'options':pair,'base':result['plan_base']}
     # A fresh state load restores both recipes and their explanations, with
     # no additional bridge call, job or shot mutation.
     count=database.jobs.count_documents({'coffee_id':coffee_id})
     with patch('src.main.bridge_reply',side_effect=AssertionError('reload must not generate')):
      for _ in range(2):
       reopened=self.http.get('/state').json()
       self.assertIsNone(reopened['active_job'])
       self.assertEqual(reopened['recipe_proposals'][coffee_id],expected)
     self.assertEqual(database.jobs.count_documents({'coffee_id':coffee_id}),count)
     self.assertEqual(database.shots.count_documents({'coffee_id':coffee_id,'status':'planned'}),int(index>0))
     if index:
      self.assertEqual(database.shots.find_one({'id':previous['id']})['revision'],previous['revision'])
     choice_url='/chat/'+job_id+'/plan'
     choice=self.http.post(choice_url,json={'variant':variant})
     self.assertEqual(choice.status_code,200,choice.text)
     saved=choice.json()
     self.assertEqual((saved['paper'],saved['grind'],saved['revision']), (paper,grind,index+1))
     self.assertIsNone(saved['yield_g'])
     self.assertEqual(database.shots.count_documents({'coffee_id':coffee_id,'status':'planned'}),1)
     self.assertNotIn(coffee_id,self.http.get('/state').json()['recipe_proposals'])
     self.assertEqual(self.http.post(choice_url,json={'variant':variant}).json(),saved)
     other=next(option for option in pair if option!=variant)
     self.assertEqual(self.http.post(choice_url,json={'variant':other}).status_code,409)
     if index: self.assertEqual(saved['id'],previous['id'])
     previous=saved
   self.assertEqual(database.shots.find_one({'id':logged['id']})['yield_g'],34)

 def test_recipe_options_reject_invalid_output_and_stale_choice(self):
  from pymongo import MongoClient
  self._use_recipe_test_owner('stale-comparison-owner')
  coffee=self.http.post('/coffees',json={'name':'Legacy planned recipe fixture'}).json()
  row=self.http.post('/shots',json={'coffee_id':coffee['id'],'status':'planned','grind':'9','paper':'unknown','source':'legacy'}).json()
  recipe={'dose':14,'grind':'9','temp':'','target_yield_g':28,'target_yield_max_g':None,
          'water_temp_c':None,'water_g':None,'ice_g':None,'bloom_seconds':None,
          'pressure':'','basket':'','puck_screen':'unknown','reason':'Recent shots support keeping this grind.'}
  same={'with_paper':recipe,'without_paper':recipe}
  invalid=[
   {'with_paper':recipe},
   {**same,'without_paper':{**recipe,'yield_g':28}},
   {**same,'without_paper':{**recipe,'target_yield_max_g':27}},
   {**same,'actions':[]},
  ]
  with MongoClient(os.environ['MONGO_URL']) as mongo:
   database=mongo[os.environ['MONGO_DB']]
   for index,body in enumerate(invalid):
    failed,calls=self._run_recipe_comparison(database,coffee['id'],f'bad-pair-{index}',body)
    self.assertEqual((failed['status'],failed['error_code']),('failed','invalid_structured_output'))
    self.assertEqual(len(calls),1)
    self.assertEqual(database.shots.find_one({'id':row['id']})['revision'],row['revision'])
    self.assertEqual(self.http.post(f"/chat/{failed['id']}/plan",json={'variant':'with_paper'}).status_code,404)
   result,calls=self._run_recipe_comparison(database,coffee['id'],'same-pair',same)
   self.assertEqual(result['recipe_options'],same)
   self.assertEqual(len(calls),1)
   second,_=self._run_recipe_comparison(database,coffee['id'],'later-pair',same)
   self.assertEqual(second['status'],'complete',second)
   failed,_=self._run_recipe_comparison(database,coffee['id'],'newer-failed',{})
   self.assertEqual(failed['status'],'failed',failed)
   # Newer failed/other-account jobs cannot hide or replace the valid pair.
   foreign={k:v for k,v in database.jobs.find_one({'id':'later-pair'}).items() if k!='_id'}
   database.jobs.insert_one({**foreign,'account_id':'another-owner','id':'foreign-pair'})
   self.assertEqual(self.http.get('/state').json()['recipe_proposals'][coffee['id']]['jobId'],'later-pair')
   updated=self.http.put('/shots/'+row['id'],json={'coffee_id':coffee['id'],'revision':row['revision'],'grind':'9.5'})
   self.assertEqual(updated.status_code,200)
   self.assertNotIn(coffee['id'],self.http.get('/state').json()['recipe_proposals'])
   self.assertEqual(self.http.post('/chat/same-pair/plan',json={'variant':'with_paper'}).status_code,409)
   saved=database.shots.find_one({'id':row['id']})
   self.assertEqual((saved['grind'],saved['paper'],saved['source']),('9.5','unknown','legacy'))

 def test_concurrent_first_recipe_choices_share_one_plan(self):
  import httpx
  from pymongo import MongoClient
  from unittest.mock import patch
  from src.main import write_shot
  self._use_recipe_test_owner('concurrent-recipe-owner')
  coffee=self.http.post('/coffees',json={'name':'Concurrent selection fixture'}).json()
  recipe={'dose':18,'grind':'5','temp':'','target_yield_g':36,'target_yield_max_g':None,
          'water_temp_c':None,'water_g':None,'ice_g':None,'bloom_seconds':None,
          'pressure':'','basket':'','puck_screen':'unknown','reason':'Keep the established settings.'}
  pair={'with_paper':recipe,'without_paper':recipe}
  with MongoClient(os.environ['MONGO_URL']) as mongo:
   database=mongo[os.environ['MONGO_DB']]
   jobs=[self._run_recipe_comparison(database,coffee['id'],f'concurrent-{index}',pair)[0] for index in range(2)]
   self.assertEqual([job['status'] for job in jobs],['complete','complete'])
   self.assertEqual(jobs[0]['plan_create_id'],jobs[1]['plan_create_id'])

   async def choose_together():
    ready=asyncio.Event()
    waiting=0
    async def write_together(*args):
     nonlocal waiting
     waiting+=1
     if waiting==2: ready.set()
     await asyncio.wait_for(ready.wait(),timeout=5)
     return await write_shot(*args)
    with patch('src.main.write_shot',new=write_together):
     async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app),base_url='http://test',
                                 headers={'Authorization':'Bearer test'}) as api:
      return await asyncio.gather(*(
       api.post(f"/chat/{job['id']}/plan",json={'variant':variant})
       for job,variant in zip(jobs,pair)
      ))

   responses=self.http.portal.call(choose_together)
   self.assertEqual(sorted(result.status_code for result in responses),[200,409])
   saved=next(result.json() for result in responses if result.status_code==200)
   self.assertEqual(database.shots.count_documents({'coffee_id':coffee['id'],'status':'planned'}),1)
   self.assertEqual(self.http.put('/shots/'+saved['id'],json={
    'coffee_id':coffee['id'],'revision':saved['revision'],'status':'logged',
   }).status_code,200)
   self.assertNotIn(coffee['id'],self.http.get('/state').json()['recipe_proposals'])
   # An old choice still targets the occupied id after the plan is logged.
   self.assertEqual(self.http.post('/chat/concurrent-0/plan',json={'variant':'with_paper'}).status_code,409)
   next_job,_=self._run_recipe_comparison(database,coffee['id'],'concurrent-next',pair)
   self.assertNotEqual(next_job['plan_create_id'],saved['id'])
   next_choice=self.http.post('/chat/concurrent-next/plan',json={'variant':'with_paper'})
   self.assertEqual(next_choice.status_code,200,next_choice.text)
   chosen=next_choice.json()
   self.assertEqual(self.http.delete(f"/shots/{chosen['id']}?revision={chosen['revision']}").status_code,200)
   self.assertNotIn(coffee['id'],self.http.get('/state').json()['recipe_proposals'])

 def _use_recipe_test_owner(self,owner):
  from types import SimpleNamespace
  from unittest.mock import AsyncMock,patch
  self.enterContext(patch('src.main.OWNER_SUB',owner))
  self.enterContext(patch('src.main.verify_privy_access_token',AsyncMock(return_value=SimpleNamespace(user_id=owner))))

 def _run_recipe_comparison(self,database,coffee_id,job_id,body):
  import json, httpx
  from unittest.mock import AsyncMock, patch
  from src.main import run_chat
  calls=[]
  def respond(request):
   calls.append(json.loads(request.content))
   return httpx.Response(200,json={'choices':[{'message':{'content':json.dumps(body)}}]})
  with patch('src.main.run_chat',new=AsyncMock()) as worker:
   request={'id':job_id,'message':'Regenerate','coffee_id':coffee_id,'intent':'plan_variants'}
   response=self.http.post('/chat',json=request)
   self.assertEqual(response.status_code,200,response.text)
   self.assertEqual(response.json()['intent'],'plan_variants')
   self.assertEqual(self.http.post('/chat',json=request).json(),response.json())
   self.assertEqual(worker.call_count,1)
   self.assertEqual(self.http.get('/state').json()['active_job']['id'],job_id)
  original_client=httpx.AsyncClient
  with patch('src.services.bridge.httpx.AsyncClient',side_effect=lambda **kwargs:original_client(transport=httpx.MockTransport(respond),**kwargs)):
   self.http.portal.call(run_chat,database.jobs.find_one({'id':job_id}))
  return self.http.get('/chat/'+job_id).json(),calls

if __name__=='__main__':unittest.main()
