import * as React from "react";
import { useForm } from "react-hook-form";
import { yupResolver } from "@hookform/resolvers/yup";
import * as yup from "yup";
import { Link, useNavigate, useSearchParams } from "react-router";
import { toast } from "react-toastify";
import { ArrowLeft } from "lucide-react";
import {
  relatedCompany,
  resolveHeadlineMode,
  validateCandidateProfile,
  type HeadlineMode,
  DEFAULT_AI_MODEL,
  DEFAULT_AI_VERSION,
} from "@resume-builder/shared";
import {
  generatePdfFromJson,
  generateResumeStream,
  getResume,
  type GenerateResumeDto,
} from "../../services/resumeService";
import { getProfile, updateProfile, type UserResponse } from "../../services/userService";
import AiModelSelector from "../../components/resumes/AiModelSelector";
import GenerationModeToggle from "../../components/resumes/GenerationModeToggle";
import { HeadlineModeSelect } from "../../components/resumes/HeadlineModeSelect";
import { getApiKeyWarning } from "../../constants/profileWarnings";
import {
  resolveUserDefaultAi,
  resolveUserDefaultFromJsonAi,
  resolveModelSelectionInCatalog,
} from "../../constants/aiModels";
import { useAiModels } from "../../components/common/AiModelsContext";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { Textarea } from "../../components/ui/textarea";
import { Label } from "../../components/ui/label";
import { Card, CardContent, CardHeader, CardTitle } from "../../components/ui/card";
import { Alert, Checkbox, GeneratingSpinner } from "../../components/ui/misc";
import { Dialog } from "../../components/ui/dialog";
import { getJob, type JobDetail } from "../../services/jobService";
import { useJobBoard } from "../../components/jobs/JobBoardContext";
import { JobPrefillCard } from "./JobPrefillCard";
import { BoardMatchChip } from "./BoardMatchChip";
import type { BoardJobCandidate } from "../../services/jobService";
import { fallbackAnchorDownload, getFilenameFromContentDisposition } from "../../utils/downloadPdfWithOverwrite";
import { markForAutoSave, saveResumeFile } from "../../utils/saveResumeFile";
import { errorMessage } from "../../lib/apiError";

const aiGenerateSchema = yup
  .object({
    companyName: yup.string().required("Company name is required"),
    roleType: yup.string().required("Role type is required"),
    jobDescription: yup.string().required("Job description is required"),
  })
  .required();

const fromJsonSchema = yup
  .object({
    companyName: yup.string().required("Company name is required"),
    roleType: yup.string().required("Job title is required"),
    jobDescription: yup.string().required("Job description is required"),
    jsonContent: yup
      .string()
      .required("JSON content is required")
      .test("valid-json", "Invalid JSON format", (value) => {
        if (!value?.trim()) return false;
        try {
          JSON.parse(value);
          return true;
        } catch {
          return false;
        }
      }),
  })
  .required();

type AiGenerateFormData = yup.InferType<typeof aiGenerateSchema>;
type FromJsonFormData = yup.InferType<typeof fromJsonSchema>;
type JobFields = Pick<AiGenerateFormData, "companyName" | "roleType" | "jobDescription">;

const sameFields = (a: JobFields, b: JobFields) =>
  a.companyName.trim() === b.companyName.trim() &&
  a.roleType.trim() === b.roleType.trim() &&
  a.jobDescription.trim() === b.jobDescription.trim();
const EMPTY_FIELDS: JobFields = { companyName: "", roleType: "", jobDescription: "" };

const CreateResume: React.FC = () => {
  const { catalog } = useAiModels();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const fromJsonParam = searchParams.get("fromJson");
  const jobId = searchParams.get("jobId");
  const editingResumeId = searchParams.get("resumeId");
  const [loadedResumeId, setLoadedResumeId] = React.useState<string | null>(null);
  const [resumeUpdatedAt, setResumeUpdatedAt] = React.useState<string>();
  const catalogRef = React.useRef(catalog);
  catalogRef.current = catalog;
  const { refresh: refreshJobBoard } = useJobBoard();
  const [job, setJob] = React.useState<JobDetail | null>(null);
  const [jobLoading, setJobLoading] = React.useState(false);
  const [jobError, setJobError] = React.useState<string | null>(null);
  const [pendingJob, setPendingJob] = React.useState<JobDetail | null>(null);
  /** Field values last written by a job prefill; edits are anything that differs. */
  const lastPrefillRef = React.useRef<JobFields>(EMPTY_FIELDS);
  const [generateFromJson, setGenerateFromJson] = React.useState(
    () => fromJsonParam === "1" || !!editingResumeId,
  );
  const [isSubmitting, setIsSubmitting] = React.useState(false);
  const [aiModel, setAiModel] = React.useState(DEFAULT_AI_MODEL);
  const [aiVersion, setAiVersion] = React.useState(DEFAULT_AI_VERSION);
  const [profile, setProfile] = React.useState<UserResponse | null>(null);
  const [headlineMode, setHeadlineMode] = React.useState<HeadlineMode>();
  const effectiveHeadlineMode = headlineMode ?? resolveHeadlineMode(profile?.headlineMode);
  const [submitError, setSubmitError] = React.useState<string | null>(null);

  const apiKeyWarning = React.useMemo(
    () => getApiKeyWarning(profile),
    [profile],
  );

  const profileValidation = React.useMemo(() => {
    if (!profile) return null;
    return validateCandidateProfile({
      name: profile.name,
      contacts: profile.contacts,
      candidateProfile: profile.candidateProfile,
      companies: profile.companies,
    });
  }, [profile]);

  const profileWarning =
    profileValidation && !profileValidation.valid
      ? `Complete your candidate profile before generating: ${profileValidation.errors.join("; ")}`
      : null;

  const isAiGenerateDisabled =
    isSubmitting || !!apiKeyWarning || !!profileWarning;

  const aiForm = useForm<AiGenerateFormData>({
    resolver: yupResolver(aiGenerateSchema),
    defaultValues: {
      companyName: "",
      roleType: "",
      jobDescription: "",
    },
  });

  const jsonForm = useForm<FromJsonFormData>({
    resolver: yupResolver(fromJsonSchema),
    defaultValues: {
      companyName: "",
      roleType: "",
      jobDescription: "",
      jsonContent: "",
    },
  });

  // The company typed now. A prefilled job stays linked while it is still that
  // company (spelling aside); rewritten for another one, it isn't marked.
  const aiCompany = aiForm.watch("companyName");
  const aiRole = aiForm.watch("roleType");
  const jsonCompany = jsonForm.watch("companyName");
  const jsonRole = jsonForm.watch("roleType");
  const companyField = (generateFromJson ? jsonCompany : aiCompany) ?? "";
  const roleField = (generateFromJson ? jsonRole : aiRole) ?? "";
  const companyChanged = !!job && !!companyField.trim() && !relatedCompany(companyField, job.company);
  const linkedJobId = jobId && !companyChanged ? jobId : null;
  /** Set by "Link" on a board match: attach the job, keep what was typed. */
  const linkingRef = React.useRef(false);

  // Saving JSON replaces a resume when editing one, or when the selected job
  // already has one (the backend replaces the job's linked resume).
  const replacing = !!editingResumeId || (generateFromJson && !!job?.application?.resumeId);

  const generateFromJsonRef = React.useRef(generateFromJson);
  generateFromJsonRef.current = generateFromJson;

  const applyJob = React.useCallback(
    (detail: JobDetail) => {
      const fields: JobFields = {
        companyName: detail.company,
        roleType: detail.title,
        jobDescription: detail.description,
      };
      // Fill both forms so switching modes keeps the job.
      aiForm.reset({ ...aiForm.getValues(), ...fields });
      jsonForm.reset({ ...jsonForm.getValues(), ...fields });
      lastPrefillRef.current = fields;
      setJob(detail);
      setSubmitError(null);
    },
    [aiForm, jsonForm],
  );

  // Load the job selected in the sidebar (?jobId=) and prefill the form.
  React.useEffect(() => {
    if (!jobId) {
      setJob(null);
      setJobError(null);
      return;
    }
    const controller = new AbortController();
    setJobLoading(true);
    setJobError(null);
    getJob(jobId, controller.signal)
      .then((detail) => {
        const current = (generateFromJsonRef.current ? jsonForm : aiForm).getValues();
        if (linkingRef.current) {
          linkingRef.current = false;
          lastPrefillRef.current = {
            companyName: current.companyName,
            roleType: current.roleType,
            jobDescription: current.jobDescription,
          };
          setJob(detail);
          return;
        }
        const edited =
          !sameFields(current, lastPrefillRef.current) && !sameFields(current, EMPTY_FIELDS);
        if (edited) setPendingJob(detail);
        else applyJob(detail);
      })
      .catch((error: unknown) => {
        if ((error as { name?: string }).name === "CanceledError") return;
        const status = (error as { response?: { status?: number } }).response?.status;
        setJobError(status === 404 ? "That job no longer exists." : "Could not load the job details.");
      })
      .finally(() => {
        if (!controller.signal.aborted) setJobLoading(false);
      });
    return () => controller.abort();
  }, [jobId, aiForm, jsonForm, applyJob]);

  const linkBoardJob = (candidate: BoardJobCandidate) => {
    linkingRef.current = true;
    const next = new URLSearchParams(searchParams);
    next.set("jobId", candidate.id);
    setSearchParams(next);
  };

  const clearJob = () => {
    const next = new URLSearchParams(searchParams);
    next.delete("jobId");
    setSearchParams(next, { replace: true });
  };

  // Leaving an edit (e.g. the nav link to a new resume) must not keep the
  // edited resume's company, job description and JSON in the form.
  const editedRef = React.useRef(false);
  React.useEffect(() => {
    if (editingResumeId) {
      editedRef.current = true;
      return;
    }
    if (!editedRef.current) return;
    editedRef.current = false;
    setLoadedResumeId(null);
    setResumeUpdatedAt(undefined);
    jsonForm.reset({ companyName: "", roleType: "", jobDescription: "", jsonContent: "" });
    aiForm.reset({ ...aiForm.getValues(), ...EMPTY_FIELDS });
    lastPrefillRef.current = EMPTY_FIELDS;
  }, [editingResumeId, jsonForm, aiForm]);

  React.useEffect(() => {
    if (!editingResumeId) return;
    let cancelled = false;
    setGenerateFromJson(true);
    setLoadedResumeId(null);
    setSubmitError(null);
    getResume(editingResumeId).then((resume) => {
      if (cancelled) return;
      if (resume?.status !== "completed" || !resume.resumeJson) {
        setSubmitError("Only completed resumes with JSON can be edited.");
        return;
      }
      const model = resolveModelSelectionInCatalog(resume.aiModel, resume.aiVersion, catalogRef.current);
      modelChosenRef.current = true;
      setAiModel(model.aiModel);
      setAiVersion(model.aiVersion);
      const fields = {
        companyName: resume.companyName,
        roleType: resume.roleType,
        jobDescription: resume.jobDescription,
      };
      jsonForm.reset({ ...fields, jsonContent: JSON.stringify(resume.resumeJson, null, 2) });
      aiForm.reset(fields);
      setResumeUpdatedAt(resume.updatedAt);
      setLoadedResumeId(editingResumeId);
    }).catch(() => {
      if (!cancelled) setSubmitError("Failed to load resume for editing");
    });
    return () => { cancelled = true; };
  }, [editingResumeId, jsonForm, aiForm]);

  // The user's own model pick (or an edited resume's model) is never
  // replaced by defaults arriving later.
  const modelChosenRef = React.useRef(false);

  React.useEffect(() => {
    let cancelled = false;
    getProfile()
      .then((loadedProfile) => {
        if (cancelled) return;
        setProfile(loadedProfile);
        if (editingResumeId) return;
        const useFromJson = fromJsonParam === "1"
          ? true
          : fromJsonParam === "0"
            ? false
            : !!loadedProfile.defaultGenerateFromJson;
        setGenerateFromJson(useFromJson);
        if (modelChosenRef.current) return;
        const defaults = useFromJson
          ? resolveUserDefaultFromJsonAi(loadedProfile, catalogRef.current)
          : resolveUserDefaultAi(loadedProfile, catalogRef.current);
        setAiModel(defaults.aiModel);
        setAiVersion(defaults.aiVersion);
      })
      .catch(() => {
        // optional
      });
    return () => {
      cancelled = true;
    };
  }, [fromJsonParam, editingResumeId]);

  // The model catalog arrives after the profile: resolve the defaults again
  // against it, unless a model was already chosen.
  React.useEffect(() => {
    if (!profile || editingResumeId || modelChosenRef.current) return;
    const defaults = generateFromJsonRef.current
      ? resolveUserDefaultFromJsonAi(profile, catalog)
      : resolveUserDefaultAi(profile, catalog);
    setAiModel(defaults.aiModel);
    setAiVersion(defaults.aiVersion);
    // Only when the catalog (or the profile) changes.
  }, [catalog, profile, editingResumeId]);

  const handleGenerateFromJsonChange = (checked: boolean) => {
    if (checked) {
      const aiValues = aiForm.getValues();
      jsonForm.reset({
        ...jsonForm.getValues(),
        companyName: aiValues.companyName,
        roleType: aiValues.roleType,
        jobDescription: aiValues.jobDescription,
      });
      const fromJsonDefaults = resolveUserDefaultFromJsonAi(profile, catalog);
      setAiModel(fromJsonDefaults.aiModel);
      setAiVersion(fromJsonDefaults.aiVersion);
    } else {
      const jsonValues = jsonForm.getValues();
      aiForm.reset({
        ...aiForm.getValues(),
        companyName: jsonValues.companyName,
        roleType: jsonValues.roleType,
        jobDescription: jsonValues.jobDescription,
      });
    }
    setGenerateFromJson(checked);
    setSubmitError(null);
  };

  const onAiSubmit = async (data: AiGenerateFormData) => {
    setIsSubmitting(true);
    setSubmitError(null);

    if (apiKeyWarning) {
      setSubmitError(apiKeyWarning);
      setIsSubmitting(false);
      return;
    }

    if (profileWarning) {
      setSubmitError(profileWarning);
      setIsSubmitting(false);
      return;
    }

    try {
      const payload: GenerateResumeDto = {
        companyName: data.companyName,
        roleType: data.roleType,
        jobDescription: data.jobDescription,
        ...(linkedJobId ? { jobId: linkedJobId } : {}),
        headlineMode: effectiveHeadlineMode,
      };

      const response = await generateResumeStream(payload);

      if (response.resumeId) {
        // Saved into the resume folder by itself when it finishes (AppShell).
        markForAutoSave(response.resumeId);
        // Fire-and-forget: return to the list so another job can be started.
        toast.success(
          linkedJobId
            ? "Resume generation started — the job moves to Applied once the resume is ready"
            : "Resume generation started — track progress on the Resumes page",
        );
        // The job now shows under Generating; it becomes Applied when the
        // resume completes (the sidebar refreshes on that socket event).
        if (linkedJobId) refreshJobBoard();
        aiForm.reset({
          companyName: "",
          roleType: "",
          jobDescription: "",
        });
        navigate("/resumes");
        return;
      }

      setSubmitError("Failed to start resume generation");
      setIsSubmitting(false);
    } catch (error: unknown) {
      const message = errorMessage(error, "Failed to generate resume");
      setSubmitError(message);
      toast.error(message);
      setIsSubmitting(false);
    }
  };

  const onJsonSubmit = async (data: FromJsonFormData) => {
    if (editingResumeId && loadedResumeId !== editingResumeId) return;
    setIsSubmitting(true);
    setSubmitError(null);

    try {
      const response = await generatePdfFromJson({
        companyName: data.companyName,
        roleType: data.roleType,
        jobDescription: data.jobDescription,
        jsonContent: data.jsonContent,
        ...(editingResumeId ? { resumeId: editingResumeId, resumeUpdatedAt } : {}),
        aiModel,
        aiVersion,
        ...(linkedJobId ? { jobId: linkedJobId } : {}),
      });
      const resumeId = response.headers["x-resume-id"];
      if (resumeId) {
        // Into the resume folder (or a download); shows its own toast.
        await saveResumeFile(resumeId, "resume");
      } else {
        const filename = getFilenameFromContentDisposition(response.headers["content-disposition"], "Resume.pdf");
        fallbackAnchorDownload(response.data, filename);
        toast.success(`Resume saved and downloaded as ${filename}`);
      }
      // Also a resume typed by hand: it may have matched a board job.
      refreshJobBoard();
      navigate("/resumes");
    } catch (error: unknown) {
      // fetchBlobPost already turned the server's reason into the message.
      const message = errorMessage(error, "Failed to generate PDF from JSON");

      setSubmitError(message);
      toast.error(message);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Card className="mx-auto max-w-4xl">
      <CardHeader className="flex flex-row items-center justify-between">
        <CardTitle>{editingResumeId ? "Edit Resume JSON" : "Generate Resume"}</CardTitle>
        <Link
          to="/resumes"
          className="inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="h-4 w-4" />
          Resumes
        </Link>
      </CardHeader>
      <CardContent className="space-y-4">
        {jobId ? (
          <JobPrefillCard
            job={job}
            loading={jobLoading}
            error={jobError}
            onClear={clearJob}
            companyChanged={companyChanged}
          />
        ) : !editingResumeId ? (
          <BoardMatchChip company={companyField} title={roleField} onLink={linkBoardJob} />
        ) : null}

        <label className="flex items-center gap-2 text-sm">
          <Checkbox
            checked={generateFromJson}
            disabled={!!editingResumeId}
            onCheckedChange={handleGenerateFromJsonChange}
          />
          Generate from JSON
        </label>

        {apiKeyWarning ? <Alert variant="warning">{apiKeyWarning}</Alert> : null}
        {profileWarning && !generateFromJson ? (
          <Alert variant="warning">
            {profileWarning}{" "}
            <Link to="/settings" className="underline">
              Open Settings
            </Link>
          </Alert>
        ) : null}

        {replacing ? (
          <Alert variant="default">
            {editingResumeId
              ? "Saving replaces the existing resume and preserves its application link."
              : "This job already has a resume. Saving replaces it (its cover letter is removed) and keeps its application link."}
          </Alert>
        ) : !generateFromJson ? (
          <Alert variant="default">You can start multiple AI resume jobs. Track their progress on the Resumes page.</Alert>
        ) : null}

        {submitError ? <Alert variant="destructive">{submitError}</Alert> : null}

        {generateFromJson ? (
          <form
            className="space-y-4"
            onSubmit={jsonForm.handleSubmit(onJsonSubmit)}
          >
            <div className="space-y-2">
              <Label>Company name</Label>
              <Input {...jsonForm.register("companyName")} />
            </div>
            <div className="space-y-2">
              <Label>Job title</Label>
              <Input {...jsonForm.register("roleType")} />
            </div>
            <div className="space-y-2">
              <Label>Job description</Label>
              <Textarea rows={6} {...jsonForm.register("jobDescription")} />
            </div>
            <div className="space-y-2">
              <Label>Resume JSON</Label>
              <Textarea rows={12} {...jsonForm.register("jsonContent")} />
            </div>
            <AiModelSelector
              aiModel={aiModel}
              aiVersion={aiVersion}
              onChange={(model, version) => {
                modelChosenRef.current = true;
                setAiModel(model);
                setAiVersion(version);
              }}
            />
            <Button type="submit" disabled={isSubmitting || (!!editingResumeId && loadedResumeId !== editingResumeId)} className="w-full">
              {isSubmitting ? (
                <span className="inline-flex items-center gap-2">
                  <GeneratingSpinner className="h-5 w-5" />
                  Generating…
                </span>
              ) : (
                replacing ? "Replace Resume" : "Generate from JSON"
              )}
            </Button>
          </form>
        ) : (
          <form className="space-y-4" onSubmit={aiForm.handleSubmit(onAiSubmit)}>
            <div className="space-y-2">
              <Label>Company name</Label>
              <Input {...aiForm.register("companyName")} />
            </div>
            <div className="space-y-2">
              <Label>Role type</Label>
              <Input {...aiForm.register("roleType")} />
            </div>
            <div className="space-y-2">
              <Label>Job description</Label>
              <Textarea rows={10} {...aiForm.register("jobDescription")} />
            </div>
            <div className="space-y-2">
              <Label>Model setting</Label>
              <GenerationModeToggle
                compact
                value={profile?.generationMode ?? "normal"}
                onChange={(generationMode) => {
                  setProfile((prev) => (prev ? { ...prev, generationMode } : prev));
                  void updateProfile({ generationMode }).catch(() =>
                    toast.error("Failed to save generation mode"),
                  );
                }}
              />
            </div>
            <HeadlineModeSelect
              id="generate-headline-mode"
              mode={effectiveHeadlineMode}
              onChange={setHeadlineMode}
              disabled={isSubmitting}
            />
            <p className="text-xs text-muted-foreground">
              Steps: JD requirements → summary → experience → skills. Up to 8 resumes can generate at once;
              progress shows on the Resumes page.
            </p>
            <Button
              type="submit"
              disabled={isAiGenerateDisabled}
              className="w-full"
            >
              {isSubmitting ? (
                <span className="inline-flex items-center gap-2">
                  <GeneratingSpinner className="h-5 w-5" />
                  Starting…
                </span>
              ) : (
                "Generate resume"
              )}
            </Button>
          </form>
        )}
      </CardContent>

      <Dialog
        open={pendingJob !== null}
        onOpenChange={(open) => !open && setPendingJob(null)}
        title="Replace your edits?"
        description={pendingJob ? `${pendingJob.title} · ${pendingJob.company}` : undefined}
        footer={
          <>
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                if (pendingJob) setJob(pendingJob);
                setPendingJob(null);
              }}
            >
              Keep my edits
            </Button>
            <Button
              type="button"
              onClick={() => {
                if (pendingJob) applyJob(pendingJob);
                setPendingJob(null);
              }}
            >
              Use this job
            </Button>
          </>
        }
      >
        <p className="text-sm">
          You changed the company, role or job description. Replace them with the selected job&apos;s details?
        </p>
      </Dialog>
    </Card>
  );
};

export default CreateResume;
