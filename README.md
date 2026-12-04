# STADVDB MCO2: Distributed Transaction Management (Group 5, S40B)

A 3-node distributed database built on the CCS Cloud. One web app runs on every node and gives users access to all records, no matter which node they connect to. We code our own sharding, replication, concurrency control, and crash recovery (no built-in MySQL replication).

## Team

| Pair                               | Members        | Owns                                                                 |
| ---------------------------------- | -------------- | -------------------------------------------------------------------- |
| **A: The Engine**            | Lanz, Aaron    | Database setup, sharding, replication, locking, recovery, deployment |
| **B: The App and the Proof** | Sofia, Alliyah | Web pages, simulation pages, testing, report, slides                 |

## The 3 nodes

|                   | Node 1 (Central)             | Node 2                       | Node 3                       |
| ----------------- | ---------------------------- | ---------------------------- | ---------------------------- |
| Data              | All rows                     | 1993 to 1996                 | 1997 to 1998                 |
| Internal IP       | 10.20.200.28                 | 10.20.200.29                 | 10.20.200.30                 |
| Web app           | http://103.231.240.136:10028 | http://103.231.240.136:10029 | http://103.231.240.136:10030 |
| MySQL (Workbench) | 103.231.240.136 : 61027      | 103.231.240.136 : 61028      | 103.231.240.136 : 61029      |
| SSH               | port 20028                   | port 20029                   | port 20030                   |

Our CCS Cloud account is **STADVDB-S40B-09** (that "09" is only the cloud account number). Our actual class group number is **Group 5**, so all submitted files use `Group5`.

Passwords are **not** in this repo. Get them from the group chat.

## Tech stack

Node.js, Express, Handlebars, MySQL 8.0 (`mysql2` package), Ubuntu 24.04 on CCS Cloud (Proxmox).

## Folder guide

| Folder / file      | What's inside                           | Main owner |
| ------------------ | --------------------------------------- | ---------- |
| `app.js`           | Starts the web server                                          | A + B      |
| `src/engine/`      | All logic that talks to the 3 databases                        | Pair A     |
| `services/real.js` | Connects the pages to `src/engine` (`USE_MOCK=false`)          | A + B      |
| `services/mock.js` | Fake engine for building pages without a database              | Pair B     |
| `routes/`          | URLs the pages use                                             | Pair B     |
| `views/`, `public/`| Handlebars pages, CSS, and browser scripts                     | Pair B     |
| `tools/`           | Pair A check scripts (A2 to A4)                                | Pair A     |
| `db/`            | SQL for the table and data loading      | Pair A     |
| `tests/`         | Test cases and logged results           | Pair B     |
| `docs/SETUP.md`  | How to access the cloud machines        | Everyone   |
| `docs/TASKS.md`  | Who does what, and the schedule         | Everyone   |
| `docs/AI-LOG.md` | Where we log AI prompts (required!)     | Everyone   |

## Run it on your laptop

```
npm install
copy .env.example .env      (Mac/Linux: cp .env.example .env)
```

Fill in `.env` (ask the group chat for the password), then:

```
npm start
```

Open http://localhost:3000.
