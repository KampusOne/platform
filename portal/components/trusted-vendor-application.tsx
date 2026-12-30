"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { usePortalAuth } from "./auth-provider";
import { portalApi } from "@/lib/api";
import { PhoneField, BirthDateField } from "./intake-fields";
import { normalizeIntakePhone } from "@/lib/intake-phone";
import campaign from "./exclusive.module.css";
import { AgentIntakeShell } from "./agent-intake-shell";
import {
  AgentOperationsFields,
  emptyOperations,
  validateOperations,
  type AgentOperations,
} from "./agent-operations-fields";
import styles from "./agent-intake.module.css";

type AgentType = "VENDOR" | "TUTOR" | "RIDER";
type AgentDraft = {
  agentType: AgentType | "";
  businessName: string;
  legalName: string;
  address: string;
  category: string;
  campus: string;
  phone: string;
  whatsapp: string;
  birth: string;
  request: string;
  acquisition: string;
  acquisitionOther: string;
  operations: AgentOperations;
};
const blank: AgentDraft = {
  agentType: "",
  businessName: "",
  legalName: "",
  address: "",
  category: "",
  campus: "",
  phone: "",
  whatsapp: "",
  birth: "",
  request: "",
  acquisition: "",
  acquisitionOther: "",
  operations: emptyOperations,
};
const categories = [
  "Restaurant",
  "Supermarket",
  "Groceries",
  "Fashion",
  "Beauty",
  "Electronics",
  "Printing",
  "Other",
];
const steps = [
  "Choose your role",
  "Your contact details",
  "Your profile",
  "Your services",
  "Your availability",
  "Review & submit",
];
const reviewStep = steps.length - 1;
const roles = [
  {
    type: "VENDOR",
    name: "Vendor",
    caption: "Sell products on campus",
    heading: "Open your campus shop.",
  },
  {
    type: "TUTOR",
    name: "Tutor",
    caption: "Teach courses and tutorials",
    heading: "Share what you know.",
  },
  {
    type: "RIDER",
    name: "Rider",
    caption: "Deliver orders to students",
    heading: "Deliver on your route.",
  },
] as const;
type ExclusiveContext = {
  university_name: string;
  applications: { id: string; agent_type: AgentType; status: string }[];
};
const roleLabels = { VENDOR: "Vendor", TUTOR: "Tutor", RIDER: "Rider" };

function ageOnDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return 0;
  const birthday = new Date(value + "T00:00:00Z");
  if (
    Number.isNaN(birthday.getTime()) ||
    birthday.toISOString().slice(0, 10) !== value
  )
    return 0;
  const today = new Date();
  let age = today.getUTCFullYear() - birthday.getUTCFullYear();
  if (
    today.getUTCMonth() < birthday.getUTCMonth() ||
    (today.getUTCMonth() === birthday.getUTCMonth() &&
      today.getUTCDate() < birthday.getUTCDate())
  )
    age--;
  return age;
}

export function ExclusiveAgentApplication() {
  const { user } = usePortalAuth();
  return <ExclusiveAgentForm key={user?.id ?? "anonymous"} />;
}

function ExclusiveAgentForm() {
  const { user } = usePortalAuth();
  const [context, setContext] = useState<ExclusiveContext | null>(null);
  const [draft, setDraft] = useState<AgentDraft>(blank);
  const [draftKey, setDraftKey] = useState("");
  const [step, setStep] = useState(0);
  const [whatsappSame, setWhatsappSame] = useState(true);
  const [terms, setTerms] = useState(false);
  const [authorized, setAuthorized] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [version, setVersion] = useState(0);
  const [saved, setSaved] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);

  const scene = roles.find((role) => role.type === draft.agentType) ?? roles[0];
  const vendor = draft.agentType === "VENDOR";
  const tutor = draft.agentType === "TUTOR";
  const roleLabel = draft.agentType ? roleLabels[draft.agentType] : "agent";
  const nameLabel = vendor
    ? "Business name"
    : tutor
      ? "Tutor or teaching name"
      : "Rider or delivery service name";
  const addressLabel = vendor
    ? "Business or pickup address"
    : tutor
      ? "Teaching or contact address"
      : "Base or pickup address";

  function update<K extends keyof AgentDraft>(field: K, value: AgentDraft[K]) {
    setError("");
    setDraft((current) => ({
      ...current,
      [field]: value,
      request: crypto.randomUUID(),
    }));
    setFieldErrors((current) => {
      if (field !== "operations") return { ...current, [field]: "" };
      const remaining = validateOperations(value as AgentOperations);
      return Object.fromEntries(
        Object.entries(current).filter(([key]) => remaining[key]),
      );
    });
  }
  useEffect(() => {
    let active = true;
    if (!user?.id) return;
    void (async () => {
      const response = await portalApi<{ context: ExclusiveContext }>(
        "/v1/trusted-vendors/context",
      );
      const key = `k1.exclusive.v5.${user.id}`;
      let restored: Partial<AgentDraft> = {},
        restoredStep = 0,
        restoredWhatsappSame = true;
      try {
        const current = sessionStorage.getItem(key);
        const previous =
          current ?? sessionStorage.getItem(`k1.exclusive.v4.${user.id}`);
        const raw =
          previous ?? sessionStorage.getItem(`k1.exclusive.v3.${user.id}`);
        if (raw) {
          const stored = JSON.parse(raw) as {
            draft?: Partial<AgentDraft>;
            step?: number;
            whatsappSame?: boolean;
          };
          restored = stored.draft ?? {};
          // Earlier drafts were explicitly vendor applications. Preserve them.
          if (!previous) restored.agentType = "VENDOR";
          const savedStep = Number(stored.step ?? 0);
          if (Number.isInteger(savedStep) && savedStep >= 0)
            restoredStep = current
              ? Math.min(reviewStep, savedStep)
              : ([0, 2, 3, reviewStep][savedStep] ?? 0);
          restoredWhatsappSame = stored.whatsappSame !== false;
        }
      } catch {
        /* Tab storage is optional. */
      }
      if (!active) return;
      setContext(response.context);
      const existing = response.context.applications.some(
        (a) => a.agent_type === restored.agentType,
      );
      if (
        existing ||
        !["VENDOR", "TUTOR", "RIDER"].includes(restored.agentType ?? "")
      ) {
        restored = {};
        restoredStep = 0;
      }
      setDraft({
        ...blank,
        ...restored,
        phone: normalizeIntakePhone(restored.phone ?? ""),
        whatsapp: normalizeIntakePhone(restored.whatsapp ?? ""),
        operations: { ...emptyOperations, ...restored.operations },
        request: restored.request || crypto.randomUUID(),
      });
      setStep(restoredStep);
      setWhatsappSame(restoredWhatsappSame);
      setDraftKey(key);
      setError("");
    })().catch((caught: unknown) => {
      if (active)
        setError(
          caught instanceof Error
            ? caught.message
            : "Exclusive onboarding could not be opened. Try again.",
        );
    });
    return () => {
      active = false;
    };
  }, [user?.id, version]);
  useEffect(() => {
    if (!draftKey) return;
    try {
      if (submitted) sessionStorage.removeItem(draftKey);
      else
        sessionStorage.setItem(
          draftKey,
          JSON.stringify({ draft, step, whatsappSame }),
        );
      sessionStorage.removeItem(draftKey.replace(".v5.", ".v4."));
      sessionStorage.removeItem(draftKey.replace(".v5.", ".v3."));
      queueMicrotask(() => setSaved(true));
    } catch {
      queueMicrotask(() => setSaved(false));
    }
  }, [draftKey, draft, step, submitted, whatsappSame]);

  function validate(currentStep: number) {
    const errors: Record<string, string> = {};
    if (currentStep === 0) {
      if (!["VENDOR", "TUTOR", "RIDER"].includes(draft.agentType))
        errors.agentType = "Choose Vendor, Tutor or Rider.";
    }
    if (currentStep === 1) {
      if (draft.legalName.trim().length < 2)
        errors.legalName = "Enter your name.";
      const age = ageOnDate(draft.birth);
      if (age < 18 || age > 110)
        errors.birth = "Exclusive agents must be at least 18.";
      if (!/^\+234[789]\d{9}$/.test(draft.phone))
        errors.phone = "Enter a valid Nigerian mobile number.";
      if (!whatsappSame && !/^\+234[789]\d{9}$/.test(draft.whatsapp))
        errors.whatsapp = "Enter a valid WhatsApp number.";
    }
    if (currentStep === 2) {
      if (draft.acquisition === "OTHER" && !draft.acquisitionOther.trim())
        errors.acquisitionOther = "Tell us where you heard about KampusOne.";
      if (draft.businessName.trim().length < 2)
        errors.businessName = `Enter your ${vendor ? "business" : "public profile"} name.`;
      if (vendor && !categories.includes(draft.category))
        errors.category = "Choose a business category.";
      if (draft.campus.trim().length < 2)
        errors.campus = "Choose or enter the campus you serve.";
      if (draft.address.trim().length < 10)
        errors.address = `Enter your ${addressLabel.toLowerCase()}.`;
    }
    if (currentStep === 3 || currentStep === 4) {
      for (const [key, message] of Object.entries(
        validateOperations(draft.operations),
      )) {
        const service = [
          "primaryOffer",
          "joiningReason",
          "fulfilmentMethods",
        ].includes(key);
        if (service === (currentStep === 3)) errors[key] = message;
      }
    }
    if (currentStep === reviewStep) {
      if (!authorized)
        errors.authorized =
          "Confirm that you can provide these products or services.";
      if (!terms) errors.terms = "Accept the agent terms to submit.";
    }
    setFieldErrors(errors);
    if (Object.keys(errors).length) {
      setError("Check the highlighted answers below.");
      requestAnimationFrame(() => heading.current?.focus());
    }
    return !Object.keys(errors).length;
  }
  function goTo(next: number) {
    if (next < reviewStep) {
      setTerms(false);
      setAuthorized(false);
    }
    setStep(next);
    setFieldErrors({});
    setError("");
    requestAnimationFrame(() => {
      heading.current?.focus({ preventScroll: true });
      window.scrollTo({ top: 0, behavior: "instant" });
    });
  }
  async function next(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !context) return;
    setError("");
    if (!validate(step)) return;
    if (step < reviewStep) {
      goTo(step + 1);
      return;
    }
    for (let index = 0; index < reviewStep; index++) {
      if (!validate(index)) {
        setStep(index);
        requestAnimationFrame(() => heading.current?.focus());
        return;
      }
    }
    setBusy(true);
    try {
      const operations = draft.operations;
      const description = `${operations.primaryOffer.trim()}. ${operations.joiningReason}. Available ${operations.serviceDays.join(", ")} from ${operations.openingTime} to ${operations.closingTime}. Support: ${operations.supportChannel}, ${operations.responseTime.toLowerCase()}.`;
      const response = await portalApi<{ id: string; status: string }>(
        "/v1/trusted-vendors/submit",
        {
          method: "POST",
          body: JSON.stringify({
            requestId: draft.request,
            agentType: draft.agentType,
            businessName: draft.businessName.trim(),
            legalName: draft.legalName.trim(),
            birthDate: draft.birth,
            description,
            address: draft.address.trim(),
            category: vendor ? draft.category : tutor ? "Tutoring" : "Delivery",
            campus: draft.campus.trim(),
            phone: draft.phone,
            whatsapp: whatsappSame ? draft.phone : draft.whatsapp,
            operations,
            ...(draft.acquisition
              ? {
                  acquisition: {
                    source: draft.acquisition,
                    other:
                      draft.acquisition === "OTHER"
                        ? draft.acquisitionOther
                        : "",
                  },
                }
              : {}),
            adultAuthorized: true,
            terms: true,
          }),
        },
      );
      setContext(
        (current) =>
          current && {
            ...current,
            applications: [
              ...current.applications,
              {
                id: response.id,
                agent_type: draft.agentType as AgentType,
                status: response.status,
              },
            ],
          },
      );
      setSubmitted(true);
      window.scrollTo({ top: 0, behavior: "instant" });
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : "Your answers are kept. Try submitting again.",
      );
    } finally {
      setBusy(false);
    }
  }
  function text(
    field:
      "legalName" | "businessName" | "address" | "campus" | "acquisitionOther",
    label: string,
    placeholder: string,
    maxLength = 160,
  ) {
    return (
      <label>
        {label}
        <input
          value={draft[field]}
          maxLength={maxLength}
          placeholder={placeholder}
          autoComplete={
            field === "legalName"
              ? "name"
              : field === "address"
                ? "street-address"
                : undefined
          }
          aria-invalid={Boolean(fieldErrors[field])}
          onChange={(event) => update(field, event.target.value)}
        />
        {fieldErrors[field] && (
          <span className="field-error" role="alert">
            {fieldErrors[field]}
          </span>
        )}
      </label>
    );
  }

  return (
    <AgentIntakeShell
      title="Your Exclusive agent profile"
      description="Join as a vendor, tutor or rider."
      className={campaign.shell}
      headingClassName={campaign.sr}
    >
      <div className={campaign.layout}>
        <aside
          className={campaign.poster}
          data-role={scene.type}
          aria-hidden="true"
        >
          <div className={campaign.rings} />
          <div
            className={campaign.art}
            data-role={scene.type}
            key={scene.type}
          />
          <strong>
            {draft.agentType ? scene.heading : "Sell, teach or deliver."}
          </strong>
        </aside>
        <section className={campaign.sheet}>
          {error && !context ? (
            <section className="state-panel" role="alert">
              <h2>Exclusive onboarding unavailable</h2>
              <p>{error}</p>
              <button
                className="button button--secondary"
                onClick={() => setVersion((current) => current + 1)}
              >
                Try again
              </button>
              <Link href="/agents" className="button button--secondary">
                Regular agent application
              </Link>
            </section>
          ) : !context ? (
            <div
              className={styles.loading}
              aria-busy="true"
              aria-label="Opening Exclusive onboarding"
            >
              <span />
              <span />
              <span />
            </div>
          ) : submitted || context.applications.length === 3 ? (
            <section className="application-success" role="status">
              <span className={campaign.success} aria-hidden="true">
                ✓
              </span>
              <h2>
                {submitted
                  ? `We have your ${roleLabel.toLowerCase()} profile`
                  : "Your agent applications are submitted"}
              </h2>
              <p>
                Our team will review your answers and contact you through your
                KampusOne email. You can check the decision in your
                applications.
              </p>
              <Link className="button button--primary" href="/agents">
                View application status
              </Link>
              {context.applications.length < 3 && (
                <button
                  type="button"
                  className="button button--secondary"
                  onClick={() => {
                    setDraft({ ...blank, request: crypto.randomUUID() });
                    setWhatsappSame(true);
                    setTerms(false);
                    setAuthorized(false);
                    setSubmitted(false);
                    goTo(0);
                  }}
                >
                  Apply for another role
                </button>
              )}
            </section>
          ) : (
            <form
              className="form-stack"
              onSubmit={(event) => void next(event)}
              noValidate
            >
              <div>
                <div className={campaign.context}>
                  <span>Exclusive application</span>
                  <small>
                    {step + 1} of {steps.length}
                  </small>
                </div>
                <div
                  role="progressbar"
                  className="onboarding-progress"
                  aria-label="Exclusive application progress"
                  aria-valuemin={0}
                  aria-valuemax={steps.length}
                  aria-valuenow={step + 1}
                >
                  <span
                    style={{ width: `${((step + 1) / steps.length) * 100}%` }}
                  />
                </div>
              </div>
              <header key={"title-" + step}>
                <h2 ref={heading} tabIndex={-1}>
                  {step === 2 && vendor ? "Your store details" : steps[step]}
                </h2>
                <p className="field-help">
                  {step === 0
                    ? "No ID uploads or face photo needed. Choose the service you’ll offer on campus."
                    : step === 1
                      ? "You must be 18 or older to use this application."
                      : step === 2
                        ? context.university_name
                        : step === 3
                          ? "Tell students what you offer and how they can get it."
                          : step === 4
                            ? "Choose your usual hours and how students can reach you."
                            : "Check your answers before sending them for review."}
                </p>
              </header>
              {error && (
                <p className="form-error" role="alert">
                  {error}
                </p>
              )}
              <fieldset key={step} className="wizard-step" disabled={busy}>
                {step === 0 && (
                  <>
                    {context.applications.length > 0 && (
                      <div className="workspace-notice" role="status">
                        <p>
                          Your applications:{" "}
                          {context.applications
                            .map(
                              (a) =>
                                `${roleLabels[a.agent_type]} (${a.status.toLowerCase().replaceAll("_", " ")})`,
                            )
                            .join(", ")}
                          .
                        </p>
                        <Link href="/agents">View application status</Link>
                      </div>
                    )}
                    <fieldset className={campaign.roles}>
                      <legend className={campaign.sr}>Agent role</legend>
                      {roles.map((role) => {
                        const existing = context.applications.some(
                          (item) => item.agent_type === role.type,
                        );
                        return (
                          <label key={role.type} className={campaign.role}>
                            <span
                              className={campaign.art}
                              data-role={role.type}
                              aria-hidden="true"
                            />
                            <span>
                              <strong>{role.name}</strong>
                              <small>
                                {existing ? "Already applied" : role.caption}
                              </small>
                            </span>
                            <input
                              type="radio"
                              name="agentType"
                              disabled={existing}
                              checked={role.type === draft.agentType}
                              value={role.type}
                              onChange={() => {
                                update("agentType", role.type);
                                update("category", "");
                              }}
                            />
                          </label>
                        );
                      })}
                    </fieldset>
                    {fieldErrors.agentType && (
                      <span className="field-error" role="alert">
                        {fieldErrors.agentType}
                      </span>
                    )}
                  </>
                )}
                {step === 1 && (
                  <>
                    {text("legalName", "Full name", "e.g. Osas Egharevba")}
                    <BirthDateField
                      value={draft.birth}
                      onChange={(value) => update("birth", value)}
                      error={fieldErrors.birth}
                      minAge={18}
                    />
                    <PhoneField
                      id="exclusive-phone"
                      label="Phone number"
                      value={draft.phone}
                      onChange={(value) => update("phone", value)}
                      error={fieldErrors.phone}
                    />
                    <label className="checkbox">
                      <input
                        type="checkbox"
                        checked={whatsappSame}
                        onChange={(event) =>
                          setWhatsappSame(event.target.checked)
                        }
                      />
                      Use this number for WhatsApp too
                    </label>
                    {!whatsappSame && (
                      <PhoneField
                        id="exclusive-whatsapp"
                        label="WhatsApp number"
                        value={draft.whatsapp}
                        onChange={(value) => update("whatsapp", value)}
                        error={fieldErrors.whatsapp}
                      />
                    )}
                  </>
                )}
                {step === 2 && (
                  <>
                    {text(
                      "businessName",
                      nameLabel,
                      vendor
                        ? "e.g. Osas Kitchen"
                        : tutor
                          ? "e.g. Osas Maths Tutorials"
                          : "e.g. Osas Deliveries",
                    )}
                    {vendor && (
                      <label>
                        Business category
                        <select
                          value={draft.category}
                          onChange={(event) =>
                            update("category", event.target.value)
                          }
                          aria-invalid={Boolean(fieldErrors.category)}
                        >
                          <option value="">Choose a category</option>
                          {categories.map((category) => (
                            <option key={category}>{category}</option>
                          ))}
                        </select>
                        {fieldErrors.category && (
                          <span className="field-error">
                            {fieldErrors.category}
                          </span>
                        )}
                      </label>
                    )}
                    {text(
                      "campus",
                      "Campus or service area",
                      "e.g. Ugbowo campus",
                      100,
                    )}
                    {text(
                      "address",
                      addressLabel,
                      vendor
                        ? "e.g. June 12 shopping complex, Ugbowo"
                        : "e.g. 12 Uselu Road, Benin City",
                      500,
                    )}
                    <label>
                      Where did you hear about KampusOne? (optional)
                      <select
                        value={draft.acquisition}
                        onChange={(event) =>
                          update("acquisition", event.target.value)
                        }
                      >
                        <option value="">Choose an option</option>
                        {[
                          "FACEBOOK",
                          "TIKTOK",
                          "WHATSAPP",
                          "INSTAGRAM",
                          "FRIENDS",
                          "OTHER",
                        ].map((value) => (
                          <option key={value} value={value}>
                            {
                              (
                                {
                                  FACEBOOK: "Facebook",
                                  TIKTOK: "TikTok",
                                  WHATSAPP: "WhatsApp",
                                  INSTAGRAM: "Instagram",
                                  FRIENDS: "Friends",
                                  OTHER: "Other",
                                } as Record<string, string>
                              )[value]
                            }
                          </option>
                        ))}
                      </select>
                    </label>
                    {draft.acquisition === "OTHER" &&
                      text(
                        "acquisitionOther",
                        "Tell us where",
                        "How you found KampusOne",
                      )}
                  </>
                )}
                {(step === 3 || step === 4) && (
                  <AgentOperationsFields
                    group={step === 3 ? "services" : "availability"}
                    value={draft.operations}
                    onChange={(value) => update("operations", value)}
                    errors={fieldErrors}
                    offerLabel={
                      vendor
                        ? "What products or services do you offer?"
                        : tutor
                          ? "Which courses or subjects do you teach?"
                          : "What delivery services and areas do you cover?"
                    }
                    offerPlaceholder={
                      vendor
                        ? "e.g. Fresh meals, groceries or printing"
                        : tutor
                          ? "e.g. 100-level maths and physics, online or on campus"
                          : "e.g. Food and parcel deliveries around Ugbowo"
                    }
                  />
                )}
                {step === reviewStep && (
                  <>
                    <dl className="application-review">
                      <dt>Agent role</dt>
                      <dd>{roleLabel}</dd>
                      <dt>Full name</dt>
                      <dd>
                        {draft.legalName} · {draft.phone}
                      </dd>
                      <dt>WhatsApp</dt>
                      <dd>{whatsappSame ? draft.phone : draft.whatsapp}</dd>
                      <dt>{vendor ? "Business" : "Profile"}</dt>
                      <dd>
                        {draft.businessName}
                        {vendor ? ` · ${draft.category}` : ""}
                      </dd>
                      <dt>Location</dt>
                      <dd>
                        {draft.campus} · {draft.address}
                      </dd>
                      <dt>Offer</dt>
                      <dd>{draft.operations.primaryOffer}</dd>
                      <dt>Available</dt>
                      <dd>
                        {draft.operations.serviceDays.join(", ")} ·{" "}
                        {draft.operations.openingTime} to{" "}
                        {draft.operations.closingTime}
                      </dd>
                      <dt>Fulfilment</dt>
                      <dd>{draft.operations.fulfilmentMethods.join(", ")}</dd>
                      <dt>Support</dt>
                      <dd>
                        {draft.operations.supportChannel} ·{" "}
                        {draft.operations.responseTime}
                      </dd>
                    </dl>
                    <details>
                      <summary>Agent terms</summary>
                      <p className="field-help">
                        Provide accurate profile and contact details, follow
                        campus rules, provide products or services as agreed and
                        respond to customers. Approval is reviewed by our team.
                        Agent access and payout eligibility are separate;
                        withdrawals require verified bank details. This
                        Exclusive campaign application applies to your selected
                        agent role and account.
                      </p>
                    </details>
                    <label className="checkbox">
                      <input
                        type="checkbox"
                        checked={authorized}
                        onChange={(event) => {
                          setError("");
                          setAuthorized(event.target.checked);
                          setFieldErrors((current) => ({
                            ...current,
                            authorized: "",
                          }));
                        }}
                      />
                      I am at least 18 and authorised to offer these products or
                      services.
                    </label>
                    {fieldErrors.authorized && (
                      <span className="field-error">
                        {fieldErrors.authorized}
                      </span>
                    )}
                    <label className="checkbox">
                      <input
                        type="checkbox"
                        checked={terms}
                        onChange={(event) => {
                          setError("");
                          setTerms(event.target.checked);
                          setFieldErrors((current) => ({
                            ...current,
                            terms: "",
                          }));
                        }}
                      />
                      I accept the agent terms and confirm these answers are
                      accurate.
                    </label>
                    {fieldErrors.terms && (
                      <span className="field-error">{fieldErrors.terms}</span>
                    )}
                  </>
                )}
              </fieldset>
              <div className={campaign.actions}>
                {step > 0 && (
                  <button
                    type="button"
                    className="button button--secondary"
                    disabled={busy}
                    onClick={() => goTo(step - 1)}
                  >
                    Back
                  </button>
                )}
                <button className="button button--primary" disabled={busy}>
                  {busy
                    ? "Submitting…"
                    : step === reviewStep
                      ? "Submit application"
                      : "Continue"}
                </button>
              </div>
              <small className={campaign.saved}>
                {saved
                  ? "Progress saved in this tab"
                  : "Keep this tab open to preserve your answers"}
                <span>{user?.email}</span>
              </small>
            </form>
          )}
        </section>
      </div>
    </AgentIntakeShell>
  );
}
