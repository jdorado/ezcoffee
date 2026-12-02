import hashlib
import os
import secrets
from datetime import datetime, timedelta, timezone

from .privy_auth import PrivyAuthContext

COOKIE = 'coffee_device'
LIFETIME = timedelta(days=90)


def token_hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


async def ensure_indexes(db):
    await db.device_sessions.create_index('token_hash', unique=True)
    await db.device_sessions.create_index('expires_at', expireAfterSeconds=0)


async def mint(db, actor, replacing: str | None = None) -> str:
    """Store a new device session for a verified identity; only the token's hash is kept."""
    if replacing:
        await db.device_sessions.delete_one({'token_hash': token_hash(replacing)})
    token = secrets.token_urlsafe(32)
    now = datetime.now(timezone.utc)
    await db.device_sessions.insert_one({
        'token_hash': token_hash(token), 'account_id': actor.user_id, 'email': getattr(actor, 'email', None), 'name': getattr(actor, 'name', None),
        'created_at': now, 'expires_at': now + LIFETIME,
    })
    return token


async def identity(db, token: str, renew: bool = False) -> PrivyAuthContext | None:
    """The identity a live (unexpired, unrevoked) device session was minted for, or None."""
    now = datetime.now(timezone.utc)
    query = {'token_hash': token_hash(token), 'expires_at': {'$gt': now}}
    row = await (db.device_sessions.find_one_and_update(query, {'$set': {'expires_at': now + LIFETIME}}) if renew else db.device_sessions.find_one(query))
    if not row:
        return None
    return PrivyAuthContext(user_id=row['account_id'], email=row.get('email'), name=row.get('name'), created_at=None, session_id=None)


async def revoke(db, token: str):
    await db.device_sessions.delete_one({'token_hash': token_hash(token)})


# The app's origin proxies /device/* so Safari sees the cookie set by the first-party host (a cookie set by a host on
# another IP is capped to 7 days); the cookie's Domain lets the API host receive it on credentialed fetches too.
def _domain() -> str | None:
    return os.getenv('COFFEE_COOKIE_DOMAIN') or None


def set_cookie(response, token: str):
    response.set_cookie(COOKIE, token, max_age=int(LIFETIME.total_seconds()), domain=_domain(), httponly=True, secure=True, samesite='lax', path='/')


def clear_cookie(response):
    response.delete_cookie(COOKIE, domain=_domain(), httponly=True, secure=True, samesite='lax', path='/')
