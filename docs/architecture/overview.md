# Architecture overview

## Purpose

Map Nest modules, request/data flow, and intentional service boundaries after splitting generation, cover-letter PDF, and shared constants into dedicated units (`ResumeGeneration`, `ChunkedResumeBuilder`, `CoverLetterPdf`, `@resume-builder/shared`).

## Module map

```mermaid
flowchart TB
  subgraph Nest["apps/backend AppModule"]
    Auth[AuthModule]
    Users[UsersModule]
    Resumes[ResumesModule]
    Ai[AiModule]
    Crypto[CryptoModule]
    OR[OpenRouterModule]
  end

  Auth --> Users
  Users --> Crypto
  Users --> OR
  Resumes --> Users
  Resumes --> Ai
  Ai --> OR

  subgraph Shared["packages/shared"]
    S1[ai-models]
    S2[resume-settings]
    S3[templates]
    S4[default-prompts]
    S5[sanitize-filename]
    S6[messages]
  end

  Resumes -.-> Shared
  Users -.-> Shared
  Ai -.-> Shared
  FE[apps/frontend] -.-> Shared
```

| Module | Responsibilities |
|--------|------------------|
| **AuthModule** | Register/login, JWT + Local strategies, AdminGuard export |
| **UsersModule** | Profile/admin CRUD, encrypt OpenRouter keys, resume settings |
| **ResumesModule** | HTTP controller, gateway, PDF templates, orchestration services |
| **AiModule** | AiService, models catalog controller, OpenRouterModelsService |
| **OpenRouterModule** | Low-level OpenRouter HTTP |
| **CryptoModule** | AES-256-GCM EncryptionService |
| **@resume-builder/shared** | Cross-app constants and pure helpers |

## Data flow (resume generate)

```mermaid
flowchart LR
  FE[Frontend] -->|SSE POST generate| Ctrl[ResumesController]
  Ctrl --> RS[ResumesService.createInProgress]
  Ctrl --> RGS[ResumeGenerationService]
  RGS --> US[UsersService keys/settings]
  RGS --> CRB[ChunkedResumeBuilder]
  CRB --> AI[AiService]
  AI --> ORS[OpenRouterService]
  ORS --> API[OpenRouter]
  RGS --> RS2[ResumesService.updateResumeWithGeneratedData]
  RS2 --> PDF[PDFKit templates]
  RGS --> JA[JobApplicationsService.markFromResume]
  RGS --> GW[ResumesGateway]
  GW -->|generate:progress/done/failed| FE
```

1. Controller validates API key, inserts `in_progress` resume, ends SSE with `resumeId`.
2. `ResumeGenerationService` runs the chunked AI steps (`ChunkedResumeBuilder`), updates Mongo, marks the linked job applied, and emits socket events.
3. Downloads rebuild PDF from `resumeJson` + user template (no PDF blob in DB).

## Refactor boundaries

Keep these seams clear when extending the system:

### ResumeGenerationService

- **Owns:** End-to-end async AI generation for an existing resume id (AI steps → update record → mark job applied → socket). Marks the resume failed (once) on any error.
- **Does not own:** HTTP/SSE framing, list filters, from-json, cover letter HTTP, template preview.
- **File:** `apps/backend/src/resumes/resume-generation.service.ts`
- **Collaborators:** `ChunkedResumeBuilder`, `UsersService`, `ResumesService`, `JobApplicationsService`, `ResumesGateway`

### CoverLetterPdfService

- **Owns:** Cover letter text normalization (JSON unwrap, dates, newlines) and PDFKit cover letter layout.
- **Does not own:** Calling OpenRouter or deciding when to regenerate; that stays in `ResumesService.ensureCoverLetterText`.
- **File:** `apps/backend/src/resumes/cover-letter-pdf.service.ts`

### ResumesService

- **Owns:** Mongo CRUD, filters, PDF template selection, downloads, retry gating, Q&A persistence, cover-letter orchestration.
- Prefer not to re-inline cover-letter PDF drawing here.

### @resume-builder/shared

- **Owns:** Shared pure data: template ids/labels, default AI model constants, resume settings resolve/defaults, default prompt strings, filename sanitize, shared error message constants.
- **Consumed by:** Nest services/controllers and Vite frontend (alias to `packages/shared/src` in dev; built `dist` in production builds).
- **Does not own:** Nest DI, Mongo schemas, or React components.

### AiService vs OpenRouterService

- **AiService:** Product-level prompts, schema flags, model id resolution, normalization.
- **OpenRouterService:** HTTP, auth header from user key, raw JSON extraction/retries.

## MongoDB collections

| Collection | Primary schema |
|------------|----------------|
| `users` | `apps/backend/src/users/schemas/user.schema.ts` |
| `resumes` | `apps/backend/src/resumes/schemas/resume.schema.ts` |

## Frontend package alignment

| Concern | Location |
|---------|----------|
| Routing / auth gates | `ProtectedLayout`, `main.tsx` |
| API + sockets | `apiClient`, `resumeService`, `socket.tsx` |
| Theme | `ThemeContext` + `theme/` |
| Shared constants | `@resume-builder/shared` |

## Related docs

- [API reference](../api/reference.md)
- [Resumes workflow](../resumes/workflow.md)
- [AI workflow](../ai/workflow.md)
- [Docs home](../README.md)
