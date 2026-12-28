<div align="center">

<img src="media/readme-hero.svg" alt="SpikeClip — Find the moments worth replaying" width="100%" />

# SpikeClip

### Turn long-form video into short-form content worth watching.

**Find promising moments in real audience and content signals. Shape them into clips. Ship them with confidence.**

<p>
  <a href="https://github.com/ahMEDhat-7/SpikeClip"><img src="https://img.shields.io/badge/status-active%20development-E85A72?style=flat-square" alt="Active development" /></a>
  <a href="https://github.com/ahMEDhat-7/SpikeClip/blob/main/LICENSE"><img src="https://img.shields.io/badge/license-MIT-43B883?style=flat-square" alt="MIT License" /></a>
  <a href="https://nodejs.org/"><img src="https://img.shields.io/badge/Node.js-20%2B-43B883?style=flat-square&logo=node.js&logoColor=white" alt="Node.js 20+" /></a>
  <a href="https://pnpm.io/"><img src="https://img.shields.io/badge/pnpm-9-F69220?style=flat-square&logo=pnpm&logoColor=white" alt="pnpm 9" /></a>
</p>

[Explore the code](https://github.com/ahMEDhat-7/SpikeClip) · [Report a vulnerability](https://github.com/ahMEDhat-7/SpikeClip/security/advisories/new) · [Read the security policy](SECURITY.md)

</div>

---

## The signal is already in the video.

The best moments aren't always the loudest ones. SpikeClip combines **creator-authorized YouTube audience-retention reports when available** with audio, visual and semantic signals to surface promising moments, then helps turn them into polished short-form videos.

No black-box guesswork at the discovery step: the core spike-detection algorithm works with measurable audience signals, scores candidate moments, and selects strong non-overlapping scenes.

## From long video to ready-to-share clips

<div align="center">

| 01 · DISCOVER | 02 · SHAPE | 03 · PRODUCE |
|:---:|:---:|:---:|
| Find evidence-backed moments | Refine scenes and composition | Render downloadable clips |
| <img src="https://img.shields.io/badge/RETENTION-E85A72?style=flat-square" alt="Audience retention" /> | <img src="https://img.shields.io/badge/STUDIO-E85A72?style=flat-square" alt="Studio" /> | <img src="https://img.shields.io/badge/EXPORT-43B883?style=flat-square" alt="Export" /> |

</div>

```mermaid
flowchart LR
    A["Authorized original video"] --> B["Retention and content signals"]
    B --> C["Normalize & merge spikes"]
    C --> D["Score candidate scenes"]
    D --> E["Select standout moments"]
    E --> F["Edit & compose"]
    F --> G["Server-side render"]
    G --> H["Short-form clips"]
    style B fill:#fce7ec,stroke:#e85a72,color:#35151e
    style E fill:#fce7ec,stroke:#e85a72,color:#35151e
    style G fill:#e3f5eb,stroke:#43b883,color:#153c2a
```

## YouTube data and media policy

SpikeClip uses the official YouTube Data API for supported metadata and the YouTube Analytics API for creator-authorized analytics reports when the connected account and video are eligible. Audience-retention reports are not a public replay-heatmap API and are not a direct copy of the YouTube Studio graph; report availability and granularity are controlled by YouTube. When retention data is unavailable, the product must not invent it and can use other configured discovery signals.

The official YouTube APIs do not provide a general-purpose video-stream download endpoint. A pasted YouTube URL is used for supported metadata lookup, not as a media download source. Users must upload an authorized original video or use another explicitly approved acquisition source before processing. SpikeClip does not rely on yt-dlp as a core dependency or bypass platform access controls.

## What makes SpikeClip different?

<table>
<tr>
<td width="50%" valign="top">

### ◉ Audience-led discovery

The discovery pipeline normalizes available retention and content signals, merges nearby candidate windows, and applies versioned scoring and boundary rules. Missing provider data is not fabricated.

</td>
<td width="50%" valign="top">

### ◫ A real editing workspace

Move from automatic discovery into a visual clip workflow. The Studio is built around editable scene actions and a reusable editing model.

</td>
</tr>
<tr>
<td width="50%" valign="top">

### ⏵ Production-minded rendering

Rendering is handled by the server-side FFmpeg pipeline and background processing—not by tying long-running work to an HTTP request.

</td>
<td width="50%" valign="top">

### ⌘ Built to integrate

A modular API foundation and shared domain logic make video workflows easier to automate and integrate beyond the web interface.

</td>
</tr>
</table>

## A little design, a lot of signal

The product interface follows the same principles as the pipeline: clarity, focus, and useful feedback.

- **Warm minimal surfaces** with a dark mode for long editing sessions.
- **SpikeClip coral** for focus, selection, and primary actions.
- **Signal green** for successful and completed states.
- **Fine borders, dotted textures, and glass panels** to add depth without visual noise.
- **Subtle motion**—scroll reveals, floating details, and restrained icon movement.
- **Accessible motion** with reduced-motion preferences respected by the application.

## Technology

| Layer | Technologies |
|---|---|
| Web | Next.js 16, React 19, TypeScript, Tailwind CSS |
| API | NestJS 11, TypeScript |
| Data | PostgreSQL 18, Prisma |
| Jobs | Redis 8, BullMQ |
| Media | MinIO-compatible object storage, FFmpeg |
| Monorepo | pnpm workspaces, Turborepo |
| Quality | Jest, Playwright, ESLint, dependency-cruiser |

## Project map

```text
SpikeClip/
├── apps/
│   ├── web/          # Next.js application and creator experience
│   └── api/          # NestJS API and background processing
├── packages/
│   └── shared/       # Shared types, domain logic and discovery algorithms
├── deploy/           # Deployment configuration
├── docker/           # Container assets
├── docs/             # Product, architecture and engineering docs
├── media/            # Repository media and README artwork
├── docker-compose.yml
└── pnpm-workspace.yaml
```

## Get started

### Requirements

- Node.js 20+
- pnpm 9
- Docker and Docker Compose

### Run locally

```bash
# Install dependencies
pnpm install

# Start infrastructure services
docker compose up -d

# Configure your local environment
cp .env.example .env
# Fill in the required values for your environment.

# Generate the Prisma client and apply migrations
pnpm prisma:migrate

# Start the applications
pnpm dev
```

For deployment configuration, environment variables, and service details, see [DEPLOYMENT.md](DEPLOYMENT.md).

## Quality checks

Run the checks relevant to your change before opening a pull request:

```bash
pnpm lint
pnpm test
pnpm test:e2e
pnpm test:ui
pnpm build
```

The end-to-end suites require the supporting services and browser setup described in the repository's engineering documentation.

## Security

Security is part of the product, not a README badge. The repository includes a [security policy](SECURITY.md) with vulnerability-reporting instructions and documented application and infrastructure controls.

- **Live alerts:** [GitHub Security and quality](https://github.com/ahMEDhat-7/SpikeClip/security)
- **Private vulnerability reports:** [Report a vulnerability](https://github.com/ahMEDhat-7/SpikeClip/security/advisories/new)
- **Policy:** [SECURITY.md](SECURITY.md)

The Security and quality page is the source of truth for current Dependabot, code-scanning, and secret-scanning alert status. Alert counts are intentionally not copied into this README because they change over time.

## Documentation

- [Product requirements](PRD.md)
- [Algorithm overview](ALGORITHM.md)
- [API reference](API.md)
- [Schema reference](SCHEMA.md)
- [Deployment guide](DEPLOYMENT.md)
- [Contributing](CONTRIBUTING.md)
- [Security policy](SECURITY.md)

---

<div align="center">

**Make every meaningful moment count.**

<sub>Built for creators, editors, teams, and developers who want a better way to find and produce the moments that matter.</sub>

</div>
