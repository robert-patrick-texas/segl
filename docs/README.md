# segl documentation

Contributor and operator manual, also published at <https://robert-patrick-texas.github.io/segl/>. The agent task queue is [`draft2/STATUS.md`](../draft2/STATUS.md). [`draft1/`](../draft1/README.md) is the frozen earlier baseline and is not the current specification.

| Document | What it answers |
|---|---|
| [SCREENSHOTS.md](SCREENSHOTS.md) | What segl looks like in each mode, in light and dark |
| [ARCHITECTURE.md](ARCHITECTURE.md) | How nginx, Python, the browser, and SQLite operate together |
| [REQUIREMENTS.md](REQUIREMENTS.md) | What the MVP must do, and what is later |
| [DECISIONS.md](DECISIONS.md) | Locked choices, including Python 3.15.3, the relative mount, and the web toolchain |
| [API.md](API.md) | HTTP and WebSocket contract |
| [DATA-MODEL.md](DATA-MODEL.md) | SQLite tables and the repository seam |
| [SECURITY.md](SECURITY.md) | Product controls for the open slots |
| [DEPLOY.md](DEPLOY.md) | `/opt/segl`, the `.deb`, systemd, nginx, and updates |
| [OPERATOR.md](../deploy/OPERATOR.md) | The short form for the person who installs segl. The package installs it. |
| [DEVELOPMENT.md](DEVELOPMENT.md) | Host tools, checks, browsers for the tests, and the dev loop |
| [RELEASING.md](RELEASING.md) | Versions, release notes, and publish destinations |
| [TEST-PLAN.md](TEST-PLAN.md) | Acceptance tests |
| [ROADMAP.md](ROADMAP.md) | Phases after the nine-slot MVP |

Vulnerability reports use the root [`SECURITY.md`](../SECURITY.md), not the product document in this folder.

The repository is public at <https://github.com/robert-patrick-texas/segl>. `draft1/`, `draft2/`, and `docs/` are all committed. Git ignores secrets and build output: a local `segl.toml` (it can hold access codes and their secret), the development `var/` directory, virtualenvs, `node_modules`, databases, and `dist/`.
