# Resumes workflow

## Purpose

Create and manage tailored resumes: **chunked** async AI generation (SSE kickoff + Socket.IO progress/completion), manual from-JSON PDF creation, retry of failed AI jobs, list filters, application Q&A, downloads, and cover letters. There is **no** generic `POST /api/resumes` create endpoint.

## Actors

| Actor | Role |
|-------|------|
| Authenticated user | Owns resumes scoped by `userId`; stores candidate profile on User |
| ResumesController | HTTP + SSE |
| ResumeGenerationService | Background orchestration entry |
| ChunkedResumeBuilder | JD requirements → experience → headline (no AI) → summary + skills (parallel) → ATS pass |
| ResumesService | CRUD, filters, download, cover letter orchestration |
| ResumesGateway | Emits `generate:progress` / `generate:done` / `generate:failed` |
| AiService / OpenRouter | Per-step model inference |
| Frontend resume list / CreateResume | Listens to sockets; generate page uses SSE |

## Sequence diagrams

### Generate (chunked SSE + background + socket)

```mermaid
sequenceDiagram
  participant UI as CreateResume
  participant API as ResumesController
  participant Svc as ResumesService
  participant Gen as ResumeGenerationService
  participant Orch as ChunkedResumeBuilder
  participant OR as OpenRouter
  participant GW as ResumesGateway
  participant List as Resumes list

  UI->>API: POST /api/resumes/generate (SSE)
  API->>Svc: validateApiKeyForGeneration
  API->>Svc: createInProgress(... status in_progress)
  API-->>UI: data: {type:started, resumeId}
  API-->>UI: end SSE stream
  Note over Gen: async after response closed
  Gen->>Orch: validateCandidateProfile then run steps
  Orch->>OR: JD requirements (gpt-4o-mini)
  Orch->>OR: experience x N (gpt-5.4-mini / fallback, concurrency 2)
  Orch->>GW: emitProgress(title) — headline from the generated experience, no AI
  par summary (claude-sonnet-4.6), written for the headline
    Orch->>OR: summary
  and skills (gpt-4o-mini)
    Orch->>OR: skills
  end
  Orch->>Orch: assembleResumeJson + normalize bullets
  Orch->>OR: ATS pass (only when keywords are missing)
  alt success
    Gen->>Svc: updateResumeWithGeneratedData + generationMeta
    Gen->>Gen: markFromResume (job → Applied, when jobId is set)
    Gen->>GW: emitDone(id)
    GW-->>List: generate:done {id}
  else failure
    Gen->>Svc: markResumeFailed (once; the job is not applied)
    Svc->>GW: emitFailed(id, message)
    GW-->>List: generate:failed {id,message}
  end
```

### From JSON

```mermaid
sequenceDiagram
  participant UI as CreateResume fromJson
  participant API as ResumesController
  participant Svc as ResumesService

  UI->>API: POST /api/resumes/from-json
  API->>API: strip cover_letter; fix mailto email
  API->>Svc: create(..., status completed, generationSource manual)
  Svc-->>UI: PDF attachment (application/pdf)
```

### Regenerate a completed resume

**Regenerate…** in a resume's ⋯ menu opens a dialog:

- **Normal / Optimization** — starts at the profile's mode; applies to this run only (the profile is unchanged).
- **Use a specific model for every step** (optional) — every AI step runs on the chosen model instead of the mode's models.

`POST /api/resumes/:id/regenerate` with `{ mode?, model? }` → `retryResume(..., overrides)` → `ResumeGenerationService.generateResume(..., overrides)` → `ChunkedResumeBuilder.resolveStepModels(mode, model)`. First-time generation, Retry and the extension send no overrides and use the profile's mode.

### Retry failed AI resume

```mermaid
sequenceDiagram
  participant UI as Resumes list
  participant API as ResumesController
  participant Svc as ResumesService
  participant Gen as ResumeGenerationService

  UI->>API: POST /api/resumes/:id/retry
  API->>Svc: retryResume
  alt not failed or completed / manual / missing key
    Svc-->>UI: 400/404
  else ok
    Svc->>Svc: status=in_progress, unset failureMessage
    Svc->>Gen: generateResume
    API-->>UI: {message: Resume generation restarted}
  end
```

## Key files

| Path | Notes |
|------|--------|
| `apps/backend/src/resumes/chunked-resume.builder.ts` | Multi-step orchestration |
| `apps/backend/src/ai/assemble-resume-json.ts` | Merge profile + AI chunks |
| `apps/backend/src/resumes/resume-generation.service.ts` | Async generation pipeline |
| `apps/backend/src/resumes/resumes.gateway.ts` | Socket.IO emits |
| `apps/frontend/src/pages/resumes/` | List + CreateResume |
| `packages/shared/src/candidate-profile.ts` | Profile types + validator |

## Job board link

`POST /api/resumes/generate` with a `jobId` ties the resume to a collected job:

| Resume state | Job board shows |
|--------------|-----------------|
| `in_progress` | **Generating** section, with the live step |
| `completed` | **Applied** (`jobapplications` row, `source: auto`) |
| `failed` (and not applied) | **Not applied** with a "Generation failed · Retry" button |

Applied always wins: a job marked applied by hand stays applied whatever its
resumes do, and a failed regenerate never un-applies it. `from-json` with a
`jobId` marks the job applied immediately (no generating phase).

## Static vs AI fields

**From profile (never AI-written):** name, primary contact, education, certifications, company shell (name, dates, job_type, product, mission).

**AI-generated:** summary, skills (from baseline), experience achievements/skills per company. The headline is chosen without AI after the experience is generated, by the headline mode (strict / balanced / adaptive): the summary, the PDF title and the ATS score all use that one headline. The decision and its reason are stored in `generationMeta.headline`.

## WebSocket events

| Event | Payload |
|-------|---------|
| `generate:progress` | `{ id, step: jd-requirements\|experience\|title\|summary\|skills\|ats, index?, total? }` |
| `generate:done` | `{ id }` |
| `generate:failed` | `{ id, message? }` |

## Error cases

| Case | Behavior |
|------|----------|
| Incomplete candidate profile | Fail before any OpenRouter call; actionable error list |
| No OpenRouter key | `400` before work starts |
| One experience call fails | Fail whole job with company name in message |
| JSON parse fail on a step | Retry once with stricter JSON; then mark failed |
| from-json path | Unchanged; bypasses chunked builder |
| Backend restarts during a generation | At startup every `in_progress` resume is marked failed ("interrupted by a server restart"); retry it |

## MongoDB data

**Resume** adds optional `generationMeta: { chunked: true, steps: [...] }`.

**User** stores `contacts[]`, `candidateProfile`, `companies[]`, `experiencePrompt`.
