# AI workflow

## Purpose

Call OpenRouter for **chunked** resume generation (JD requirements, summary, per-company experience, skills, ATS pass), cover letters, and application Q&A; expose a cached model catalog; assemble profile static data with AI chunks.

## Actors

| Actor | Role |
|-------|------|
| ChunkedResumeBuilder | Orchestrates per-step calls + progress emits |
| AiService | JD requirements / summary / skills / experience / ATS-fix calls + cover letter / Q&A |
| OpenRouterService | HTTP chat completions + `createJsonCompletion` |
| OpenRouterModelsService | Catalog + model existence check / fallback |
| UsersService | Candidate profile + decrypted API keys + resume settings |

## Chunked resume steps

| Step | Normal mode model | What it does |
|------|-------------------|--------------|
| JD requirements | `openai/gpt-4o-mini` | Required languages/skills, **preferred** skills, themes, experience requirements. Exact names kept (e.g. "AWS Lambda"). |
| Summary | `anthropic/claude-sonnet-4.6` | Sees the job's requirements section (`jdFocus`, up to 4,000 chars). |
| Experience × N | `openai/gpt-5.4-mini` (fallback `gpt-4o-mini`) | Title-matching roles (and always the most recent role, for skills the profile backs) get assigned job skills and the job's requirements section. Concurrency 2. |
| Headline | none (local rules + local semantic model) | Chosen from the generated experience by the headline mode: strict keeps the profile title; balanced tailors the specialty the experience supports; adaptive may also change occupation. Past job titles never change. |
| Skills | `openai/gpt-4o-mini` | Job skills + baseline + skills proven in bullets. |
| ATS pass | experience model | Scores the resume, adds supported missing keywords to Skills, then one edit call works missing required keywords into ≤3 bullets / the summary (`DEFAULT_ATS_FIX_PROMPT`). Edits are applied only if facts, numbers and length are kept. |

Order: JD requirements → experience → headline → summary and skills (in parallel) → ATS pass. The summary is written for the chosen headline.

**Why a resume got its headline:** hover the job title in the resume list
(headline, mode and reason). To check saved resumes without changing them:
`npm run headline:explain -w resume-builder-backend` (latest 5), `-- --latest 20`,
or `-- <resumeId>`; it prints each mode's headline and reason from the stored
experience.
Bullets contain a number only when the company context states one; no
metrics are invented.

Optimization mode runs every AI step on the cheapest economy model.
Prompts keep their line breaks (`cleanText`); temperature is 0.2–0.5 per step
and is not sent to reasoning models.

## ATS score

`packages/shared/src/ats-score.ts` (no AI) scores a resume against its job,
0–100:

| Part | Points |
|------|--------|
| Required job keywords found anywhere | 50 |
| Headline matches the job title | 15 |
| Required keywords used in the summary or bullets (not only in Skills) | 15 |
| Preferred keywords found | 10 |
| Format: standard sections, summary 60–140 words, email and phone | 10 |

Keywords come from the job text (a tech + practices vocabulary, split into
required/preferred by section headings and "nice to have" / "a plus"
wording) plus the model's extraction; matching handles aliases (NodeJS =
Node.js, k8s = Kubernetes), plurals and word boundaries. A keyword is
"supported" only if the candidate's profile backs it (listed skill, implied
by a listed tool, or a general practice); unsupported ones are never added
and are listed as "You may be missing" in the badge tooltip.

The score is stored in `resume.generationMeta.ats` and shown as a badge in the
resume list (the list endpoint returns it). Older resumes are scored in the
background when the backend starts.

## Sequence diagram

```mermaid
sequenceDiagram
  participant Gen as ResumeGenerationService
  participant Orch as ChunkedResumeBuilder
  participant AI as AiService
  participant OR as OpenRouterService

  Gen->>Orch: run(profile, JD, keys)
  Orch->>AI: extractJdRequirements
  Orch->>AI: generateCompanyExperience (concurrency 2)
  Orch->>Orch: headline (selectResumeHeadlineWithSemantics, no AI)
  par summary for the headline
    Orch->>AI: generateSummaryChunk
  and skills
    Orch->>AI: generateSkillsChunk
  end
  Orch->>Orch: assembleResumeJson + normalizeResumeExperienceBullets
  Orch->>AI: improveAtsCoverage (only when keywords are missing)
  Orch-->>Gen: resumeJson + generationMeta
```

## Key files

| Path | Notes |
|------|--------|
| `apps/backend/src/resumes/chunked-resume.builder.ts` | Orchestrator |
| `apps/backend/src/ai/assemble-resume-json.ts` | Merge |
| `apps/backend/src/ai/prepare-company-experience-instructions.ts` | Experience system prompt |
| `apps/backend/src/ai/schemas/*.ts` | Per-step JSON shapes |
| `packages/shared/src/default-prompts.ts` | Summary / skills / experience defaults |
| `packages/shared/src/ai-models.ts` | Per-step model constants |
| `packages/shared/src/candidate-profile.ts` | Completeness validator |

Resume generation is chunked-only via `ChunkedResumeBuilder` (JD requirements, per-company experience, headline, summary, skills, ATS pass).

## Cover letter / Q&A

Unchanged: use assembled `resumeJson` from the completed resume; prompts from profile.

## Error cases

| Case | Behavior |
|------|----------|
| Incomplete profile | BadRequest before any API call |
| Missing model in catalog | Fallback (e.g. experience → gpt-4o-mini) with warning |
| JSON parse failure | One retry with stricter json_object |
| Experience call fails | Propagate with company name |
