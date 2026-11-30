<p align="center">
  <img src="coffee_app/public/ezcoffee-logo-header.png" alt="ezcoffee" width="300">
</p>

<p align="center">
  <strong>An open-source coffee journal for dialing in espresso and pour-over.</strong>
</p>

<p align="center">
  Track beans once, log every brew, compare what changed, and keep the recipes
  worth repeating.
</p>

<p align="center">
  <a href="https://ezcoffee.space"><strong>Try ezcoffee</strong></a>
  ·
  <a href="#run-it-yourself">Run it yourself</a>
  ·
  <a href="#what-you-can-track">Features</a>
</p>

<p align="center">
  <a href="https://github.com/jdorado/ezcoffee/actions/workflows/ci.yml"><img src="https://github.com/jdorado/ezcoffee/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-222222.svg" alt="MIT License"></a>
  <img src="https://img.shields.io/badge/self--host-Docker-555555.svg" alt="Self-host with Docker">
</p>

## Your coffee, with a memory

Great coffee is iterative. A grind adjustment, a hotter brew, a longer bloom,
or a different ratio can turn the same beans into a different cup—but only if
you remember what happened last time.

ezcoffee is a focused brew log for coffee enthusiasts. It keeps beans,
espresso shots, pour-over brews, recipes, tasting notes, and planned experiments
in one quiet, installable web app. There are no feeds, leaderboards, or
gamification: just a useful record of how you brewed and what you enjoyed.

The brew form adapts to your setup. Start with a Lelit Mara X, a generic
espresso machine, standard pour-over, or a custom profile. Then choose which
fields appear and the order in which you record them.

## What you can track

### Espresso

- Dose, yield, ratio, grind size, brew time, and first drip.
- Pressure, basket, paper filter, puck screen, and temperature or PID setting.
- Planned next tests kept separate from completed shots.
- One-click recipe reuse without copying measured results or tasting notes.
- Dialed-in recipe locks, roast windows, taste balance, outcome, and rating.

### Pour-over and filter coffee

- Coffee dose, water quantity, and automatically calculated brew ratio.
- Water temperature, grind size, total brew time, and bloom time.
- Optional ice quantity for iced pour-over.
- Taste notes, body (light to full), texture (smooth to gritty), result, and enjoyment rating.

### Coffee library

- Coffee name, roaster or brand, roast date, origin, variety, process, roast
  level, single origin or blend, decaf, and notes.
- Brew history stays attached when a finished bag is archived.
- Canister markers make several coffees easy to tell apart on the bar.

All records are revisioned so a stale edit cannot silently overwrite a newer
one. Coffee details are stored once per coffee; profile settings only decide
which brew fields you want to see.

## Use the hosted app

[ezcoffee.space](https://ezcoffee.space) is the free hosted version. Sign in
with Privy and your coffees, brews, and profile remain scoped to your verified
account.

The hosted profile also supports a small coffee assistant for every registered
user. It can discuss the selected coffee using your profile and a bounded
snapshot of recent brews. When explicitly asked, it can propose coffee or brew
creates and updates; the authenticated API applies them through the same
account, revision, and field validation as the forms. The model receives no
database credentials or direct write token and cannot see another account.

Hosted AI is configuration-gated and fails closed when it is not enabled.

## Run it yourself

The open-source edition is free, local-first to operate, and does not require an
account or AI provider. You need Docker with Compose v2.

```sh
git clone https://github.com/jdorado/ezcoffee.git
cd ezcoffee
cp .env.example .env
docker compose -f compose.yml -f compose.local.yml up -d --build --wait
```

Open [http://127.0.0.1:5176](http://127.0.0.1:5176). Your data is stored in the
`mongo_data` Docker volume.

```sh
docker compose -f compose.yml -f compose.local.yml down
```

Stopping the stack does not delete the volume or your coffee data. The default
bind is loopback-only. If you expose ezcoffee to a network, add authentication
and HTTPS first: the self-host profile is intentionally anonymous.

### Make the journal yours

Use the Profile tab to select a brew-method preset, name your equipment, and
show, hide, or reorder tracked fields. You can also seed local defaults in the
untracked `.env` file:

```dotenv
ESPRESSO_MACHINE_LABEL=My espresso machine
GRINDER_LABEL=My grinder
DEFAULT_DOSE_G=18
DEFAULT_GRIND=12
DEFAULT_BASKET=Double basket
DEFAULT_PAPER=no
DEFAULT_TEMP=I
DEFAULT_PUCK_SCREEN=yes
```

See [.env.example](.env.example) for the supported settings. Empty values keep
the public defaults generic.

Tap a number on a shot card to edit it in place. Enter or the checkmark saves;
Escape or the cross cancels. The pencil opens the full details popup. The next
shot supports the same quick edits plus **Edit plan**; saving its recipe keeps
it planned until you log a brew. Stale edits are rejected with a reload action.
Enjoyment ratings run from 1 to 5 stars in half-star steps, including 3.5 and 4.5.
Tap the left or right half of a star to choose a half or whole rating.

Bean details owns one shared coffee definition (name, roaster and bean attributes).
The coffee page has a small **Bag details** link. Its sheet is a plain list of the
bean's bags, newest first, each with its roast, freeze and out-of-the-freezer
dates. Tap a bag to edit any date, add or remove out dates, or delete it;
**Took some out** on the current frozen bag and **+ Add a bag** are one tap away.
Adding a bag or taking some out makes that record current; earlier records stay
so older shots keep their freshness. The coffee picker shows each bean once,
sorted by rating.

Weights, remaining grams and freezer capacity are not tracked. Shot logs can be
incomplete. Brew and chat history remain shared across records of the same bean;
new brews and plans use its current record. Existing record IDs, old weights and
shot links are preserved. Deleting a bag hides it and its thaws from the visible
logbook without deleting stored shot history.

The displayed active age counts days before freezing and after thawing as a
rough freshness guide. Freezing slows aging but does not stop it completely;
use your shot ratings to judge how the coffee is actually tasting.

The bean score combines all rated brews from every bag of the bean, excluding
planned, adjustment, failed, and choked brews. A new bag keeps the bean's score.
It compares each brew's effective coffee age with the latest rated brew's age:
every 14 days of difference halves its weight. Frozen days are paused, so a
later batch at the same effective age can use the earlier batch's ratings fully.
Both younger and older coffee ages count less as they move away from the latest
brew's age. Missing roast dates fall back to elapsed brew dates.

The freshness window depends on roast level, in active days: light and
medium-light 10–35, medium 7–28 (also used when unset), medium-dark and dark
4–21. It is the strongest weight: every three days outside it halves a brew's
influence, and a below-usual rating from an outside-window brew is halved again,
because too fresh or past peak explains it. The result is blended with your usual
in-window rating (worth one brew), so a single off-window rating cannot define a
bean. Each brew's weight also halves every 180 days of calendar time.

These are simple product heuristics, not precise freshness predictions. The score
is the weighted mean plus 25% of the weighted positive differences above that
mean; a lone high rating's bonus shrinks with its evidence weight. The score
updates with your records, not merely as calendar time passes. The calculation
treats freezing as a full pause and does not estimate slow freezer aging.

## Install it as an app

ezcoffee is a Progressive Web App (PWA). Open **Profile → Install ezcoffee**:
compatible Android and desktop browsers open their native install dialog, while
Safari shows the exact **Add to Home Screen** or **Add to Dock** steps. The
option disappears after installation.

The service worker provides a safe offline reconnect page; coffee records remain
server-backed and are not copied into an offline browser cache.

## How it works

```text
React + TypeScript PWA
          │
       FastAPI
          │
        MongoDB
```

The project deliberately stays small: one frontend, one API, and MongoDB as the
canonical record store. Hosted authentication and coffee chat are optional
profiles, not requirements for self-hosting.
Hosted coffee chat can open public coffee links and search roasters' current
offerings through the bridge's native web tools, with source links in replies.
Private logbook facts still come from the account's canonical records.

| Profile | Intended use | Authentication | Coffee assistant |
| --- | --- | --- | --- |
| `selfhost` | Your own local installation | None by default | Off |
| `hosted` | Free multi-user service | Privy | the private CLI bridge for every registered user |
| `personal` | Maintainer's private deployment | Owner-only Privy | the private CLI bridge |

## Local development

You need Node.js, Python 3.11+, and MongoDB. The development helper expects a
Python virtual environment at `coffee_api/.venv` and starts a loopback Mongo
process when `MONGO_URL` is not set.

```sh
pnpm --dir coffee_app install
python3 -m venv coffee_api/.venv
coffee_api/.venv/bin/pip install -r coffee_api/requirements.txt
cp coffee_app/.env.example coffee_app/.env.local
pnpm run dev
```

Frontend: [http://127.0.0.1:5176](http://127.0.0.1:5176). API:
[http://127.0.0.1:8001](http://127.0.0.1:8001).

```sh
pnpm run build
pnpm test
```

Tests use an isolated Mongo database and must never point at personal records.
Authenticated local development fails closed when Privy is not configured;
there is no anonymous fallback for the hosted or personal profiles.

## Production and hosted deployment

There are two environments: local and production. Production secrets belong in
a protected file outside the checkout—never in Git, browser code, Vercel build
variables intended for clients, or Compose examples.

The hosted frontend deploys from `coffee_app` on Vercel. The FastAPI service is
deployed from [compose.hosted.yml](compose.hosted.yml), bound to loopback on its
VM, and exposed through an HTTPS reverse proxy. Every push to `main` must pass
CI before the exact commit is deployed.

For a production self-host, provide Mongo through your own protected runtime
environment:

```sh
sudo install -d -m 700 /etc/ezcoffee
sudo install -m 600 profiles/production.env.example /etc/ezcoffee/production.env
# Edit /etc/ezcoffee/production.env with the real MONGO_URL.
docker compose --env-file /etc/ezcoffee/production.env -f compose.yml up -d --build --wait
```

Hosted chat uses the private Ezenciel CLI bridge at the `medium` level with native
structured output. The bridge owns the models and rotates its accounts; EzCoffee
sends only a level (`low`, `medium` or `high`). Operators configure
`BRIDGE_API_KEY`, `BRIDGE_BASE_URL`, and `BRIDGE_REASONING_EFFORT` (the default
level) in the protected API runtime environment. The browser
never receives the bridge key. The VM API joins the existing private
`stocks-bridge-net`; the public self-host profile requires no bridge.

Authenticated `/chat` callers may optionally send `reasoning_effort`
(`low`, `medium` or `high`). The bridge's `/v1/models` endpoint lists what each
level maps to. Retries preserve an explicit level and use the current default
when the caller omitted it. If the effective level changes, the new selection
gets its own retry limit. Older chat jobs use the current default on retry
because they only stored the effective level.
See [profiles/hosted.env.example](profiles/hosted.env.example) for placeholders
and [PUBLICATION_SCOPE.md](PUBLICATION_SCOPE.md) for release boundaries.

The maintainer-only migration profile is documented separately in
[docs/PERSONAL_PROFILE.md](docs/PERSONAL_PROFILE.md).

## Contributing

Bug reports, focused improvements, and support for more coffee equipment or
brew workflows are welcome. Keep contributions aligned with the project's
small architecture and minimalist black-and-white interface. Please run
`pnpm test` and `pnpm run build` before opening a pull request.

Useful areas to improve include:

- Espresso and filter-coffee tracking workflows.
- Equipment presets that stay generic and machine-independent.
- Accessibility and mobile/PWA behavior.
- Import and export formats that preserve record ownership and history.
- Documentation for new self-hosters.

## FAQ

### Is ezcoffee only for espresso?

No. It includes tailored tracking for espresso, pour-over, iced pour-over, and
custom brew setups.

### Do I need an AI key?

No. The self-hosted coffee journal works without AI. The hosted service uses
its own server-side the private CLI bridge key for registered users.

### Can I use SQLite instead of MongoDB?

Not currently. MongoDB is the canonical store for both local and hosted
profiles, which keeps behavior and revision checks consistent.

### Is this a coffee inventory or café POS system?

No. ezcoffee is a personal coffee journal and brew tracker for learning from
your own espresso shots and filter brews.

## License

ezcoffee is open source under the [MIT License](LICENSE).
