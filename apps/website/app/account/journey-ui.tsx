"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";
import Link from "next/link";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  CircleAlert,
  Save,
  Baby,
  UserRound,
  Users,
  Heart,
  Plus,
} from "lucide-react";
import {
  clearInvalidSelections,
  evaluateForm,
  evaluateGroup,
  healthMembers,
  healthMemberSections,
  type GroupValues,
  type HealthEntry,
  normalizeMotorRegistration,
  selectionOptions,
  type CustomerJourney,
  type CustomerNotice,
  type FormValue,
  type MotorCategory,
  type MotorEntry,
  type RuntimeField,
} from "@insurance/contracts";
import {
  Feedback,
  Heading,
  Loading,
  messageOf,
  useCustomerData,
} from "./account-ui";
import {
  CustomerError,
  customerRequest,
  motorHandoffKey,
  healthStartHref,
  motorStartHref,
  signInHref,
  startHref,
} from "./customer-client";
import { RegistrationLookup, SimulatorQuotes } from "./simulator-ui";

type Selection = {
  product?: string;
  plan?: string;
  title?: string;
  notice: CustomerNotice;
};
type Answers = Record<string, FormValue>;
type Choice = { field: string; message: string };

export function StartJourney({
  product,
  plan,
}: {
  product: string;
  plan: string;
}) {
  return (
    <StartPrivateDraft
      next={startHref(product, plan)}
      request={{ productId: product, planId: plan }}
    />
  );
}

export function StartMotor({
  category,
  entry,
}: {
  category: MotorCategory;
  entry: MotorEntry;
}) {
  const labels = { car: "car", bike: "bike", commercial: "commercial vehicle" };
  return (
    <StartPrivateDraft
      next={motorStartHref(category, entry)}
      request={{ category, entry }}
      motorTitle={
        entry === "new"
          ? "New " + labels[category] + " insurance"
          : labels[category][0]!.toUpperCase() +
            labels[category].slice(1) +
            " insurance"
      }
    />
  );
}

export function StartHealth({ entry }: { entry: HealthEntry }) {
  return (
    <StartPrivateDraft next={healthStartHref(entry)} request={{ entry }} />
  );
}

function pendingRegistration(next: string) {
  try {
    const stored = JSON.parse(
      sessionStorage.getItem(motorHandoffKey) ?? "null",
    );
    return stored?.next === next && stored.expires > Date.now()
      ? stored.registration
      : undefined;
  } catch {
    return undefined;
  }
}

function StartPrivateDraft({
  next,
  request,
  motorTitle,
}: {
  next: string;
  request:
    | { productId: string; planId: string }
    | { category: MotorCategory; entry: MotorEntry }
    | { entry: HealthEntry };
  motorTitle?: string;
}) {
  const prefix =
    "category" in request ? "motor/" : "entry" in request ? "health/" : "";
  const state = useCustomerData<Selection>(
    prefix + "selection",
    next,
    JSON.stringify(
      "category" in request ? { category: request.category } : request,
    ),
  );
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const identifier = useRef("");
  const selection = state.data;
  if (!selection) return <Loading {...state} />;
  async function start(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selection || busy) return;
    identifier.current ||= crypto.randomUUID();
    setBusy(true);
    setError("");
    try {
      const result = await customerRequest<{ id: string }>(
        prefix + "drafts",
        "POST",
        {
          ...request,
          ...(motorTitle && { registration: pendingRegistration(next) }),
          draftId: identifier.current,
          noticeVersion: selection.notice.version,
          synthetic: true,
        },
      );
      if (motorTitle) sessionStorage.removeItem(motorHandoffKey);
      window.location.replace("/account/journeys/" + result.id);
    } catch (failure) {
      if (failure instanceof CustomerError && failure.status === 401) {
        window.location.replace(signInHref(next));
        return;
      }
      setError(messageOf(failure));
      setBusy(false);
    }
  }
  return (
    <>
      <Heading title="Start a private draft">
        <p>
          {motorTitle ??
            selection.title ??
            selection.product + " · " + selection.plan}
        </p>
      </Heading>
      <section className="detail-panel customer-panel customer-journal">
        <h2>Before you begin</h2>
        <p>{selection.notice.text}</p>
        <p>
          Your choices will be saved privately in your account. Use fictional
          details only.
        </p>
        <form className="customer-form" onSubmit={start}>
          <label className="customer-check">
            <input type="checkbox" required /> I’ve read the privacy notice and
            will use synthetic data only.
          </label>
          <Feedback message={error} />
          {error && (
            <button
              className="button outline"
              type="button"
              onClick={() => {
                setError("");
                state.retry();
              }}
            >
              Reload privacy notice
            </button>
          )}
          <button className="button primary" disabled={busy}>
            {busy ? "Creating draft…" : "Create private draft"}{" "}
            <ArrowRight size={18} aria-hidden />
          </button>
        </form>
      </section>
    </>
  );
}

function Steps({ labels, step }: { labels: string[]; step: number }) {
  return (
    <ol className="customer-steps" aria-label="Journey progress">
      {labels.map((label, index) => (
        <li key={index} aria-current={index === step ? "step" : undefined}>
          <span aria-hidden>
            {index < step ? <Check size={15} /> : index + 1}
          </span>
          {label}
        </li>
      ))}
    </ol>
  );
}

function Question({
  field,
  required,
  answers,
  onChange,
  issue,
  inputId,
}: {
  field: RuntimeField;
  required: boolean;
  answers: Answers;
  onChange: (key: string, value: FormValue | undefined) => void;
  issue?: string;
  inputId?: string;
}) {
  const { key, label, help } = field;
  const id = inputId ?? key;
  const value = answers[key];
  const options = selectionOptions(field, answers);
  const [search, setSearch] = useState("");
  const canSearch = Boolean(field.master && options.length > 12);
  const choices =
    canSearch && search.trim()
      ? options.filter(
          (option) =>
            option.key === value ||
            option.label.toLowerCase().includes(search.trim().toLowerCase()),
        )
      : options;
  const details =
    [help && id + "-help", issue && id + "-error"].filter(Boolean).join(" ") ||
    undefined;
  const unavailable = Boolean(field.master?.parentField && !options.length);
  const fixed =
    ["motor_category", "motor_entry"].includes(key) ||
    (key === "health_coverage" &&
      ["individual", "family"].includes(String(answers.health_entry))) ||
    (["health_history", "health_prior_intent"].includes(key) &&
      ["renewal", "portability"].includes(String(answers.health_entry)));
  const control = fixed ? (
    <span className="customer-fixed" id={id}>
      {readable(field, answers)}
    </span>
  ) : ["text", "integer", "date"].includes(field.type) ? (
    <input
      id={id}
      type={field.type === "integer" ? "number" : field.type}
      value={value === undefined ? "" : String(value)}
      min={field.min}
      max={field.max}
      maxLength={field.type === "text" ? 20 : undefined}
      inputMode={field.type === "integer" ? "numeric" : undefined}
      autoComplete="off"
      spellCheck={false}
      aria-required={required}
      aria-invalid={!!issue}
      aria-describedby={details}
      onChange={({ target }) =>
        onChange(
          key,
          !target.value
            ? undefined
            : field.type === "integer"
              ? Number(target.value)
              : key === "motor_registration"
                ? normalizeMotorRegistration(target.value)
                : target.value,
        )
      }
    />
  ) : field.type === "multiple" ? (
    <div
      role="group"
      id={id}
      aria-labelledby={id + "-label"}
      aria-describedby={details}
    >
      {options.map((option) => {
        const selected = Array.isArray(value) ? value : [];
        return (
          <label key={option.key} className="customer-check">
            <input
              type="checkbox"
              checked={selected.includes(option.key)}
              onChange={({ target }) =>
                onChange(
                  key,
                  target.checked
                    ? [...selected, option.key]
                    : selected.filter((item) => item !== option.key),
                )
              }
            />
            {option.label}
          </label>
        );
      })}
    </div>
  ) : (
    <select
      id={id}
      value={value === undefined ? "" : String(value)}
      disabled={unavailable}
      aria-required={required}
      aria-invalid={!!issue}
      aria-describedby={details}
      onChange={(event) => {
        const option = event.target.value;
        onChange(
          key,
          !option
            ? undefined
            : field.type === "boolean"
              ? option === "true"
              : option,
        );
      }}
    >
      <option value="">
        {unavailable ? "Choose the preceding option first" : "Select an answer"}
      </option>
      {field.type === "boolean" ? (
        <>
          <option value="true">Yes</option>
          {key !== "synthetic_confirmation" && (
            <option value="false">No</option>
          )}
        </>
      ) : (
        choices.map((option) => (
          <option key={option.key} value={option.key}>
            {option.label}
          </option>
        ))
      )}
    </select>
  );
  return (
    <div className="customer-question">
      {fixed || field.type === "multiple" ? (
        <strong id={id + "-label"}>{label}</strong>
      ) : (
        <label htmlFor={id}>
          {label} {required && <span>Required</span>}
        </label>
      )}
      {help && <p id={id + "-help"}>{help}</p>}
      {canSearch && !fixed && (
        <input
          aria-label={`Search ${label.toLowerCase()}`}
          type="search"
          placeholder={`Filter ${label.toLowerCase()}`}
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
      )}
      {control}
      {issue && (
        <p id={id + "-error"} className="customer-field-error">
          {issue}
        </p>
      )}
    </div>
  );
}

function readable(field: RuntimeField, answers: Answers) {
  const value = answers[field.key];
  if (value === undefined) return "Unanswered";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (!["single", "multiple"].includes(field.type)) return String(value);
  const label = (key: FormValue) =>
    field.options.find((opt) => opt.key === key)?.label ?? "Unavailable choice";
  return Array.isArray(value) ? value.map(label).join(", ") : label(value);
}

function delta(
  questionnaire: CustomerJourney["questionnaire"],
  before: Answers,
  after: Answers,
) {
  const values: Answers = {};
  const clear: string[] = [];
  for (const { field } of evaluateForm(
    questionnaire.bundle,
    questionnaire.form,
    after,
  )) {
    const key = field.key;
    if (JSON.stringify(before[key]) === JSON.stringify(after[key])) continue;
    if (after[key] === undefined) clear.push(key);
    else values[key] = after[key];
  }
  return { values, clear };
}

const relationshipIcons = {
  self: UserRound,
  spouse: Heart,
  child: Baby,
  parent: Users,
  other: UserRound,
};

function HealthHousehold({
  questionnaire,
  answers,
  groups,
  section,
  issues,
  onChange,
}: {
  questionnaire: CustomerJourney["questionnaire"];
  answers: Answers;
  groups: GroupValues;
  section: "relationship" | "information" | "medical" | "review";
  issues: Choice[];
  onChange: (groups: GroupValues) => void;
}) {
  const { bundle, form } = questionnaire;
  const group = form.repeating?.find(({ key }) => key === healthMembers);
  const relationship = bundle.fields.find(
    ({ key }) => key === "health_relationship",
  );
  if (!group || !relationship) return null;
  const members = groups[group.key] ?? [];
  const change = (rows: typeof members) =>
    onChange({ ...groups, [group.key]: rows });
  const groupIssue = issues.find(({ field }) => field === group.key)?.message;
  const max = answers.health_entry === "individual" ? 1 : group.maxRows;

  return (
    <div className="health-members">
      {section === "relationship" && (
        <>
          <p>
            Choose who you want to include. You can start a draft for someone
            else.
          </p>
          <div
            className="health-pickers"
            role="group"
            aria-label="Add insured members"
          >
            {relationship.options.map(({ key, label }) => {
              const Icon =
                relationshipIcons[key as keyof typeof relationshipIcons] ??
                UserRound;
              const added =
                (key === "self" || key === "spouse") &&
                members.some(
                  ({ values }) => values.health_relationship === key,
                );
              return (
                <button
                  type="button"
                  className="health-picker"
                  key={key}
                  aria-label={"Add " + label.toLowerCase()}
                  disabled={added || members.length >= max}
                  onClick={() =>
                    change([
                      ...members,
                      {
                        rowId: crypto.randomUUID(),
                        values: { health_relationship: key },
                      },
                    ])
                  }
                >
                  <Icon size={21} aria-hidden /> {label}{" "}
                  <Plus size={15} aria-hidden />
                </button>
              );
            })}
          </div>
          <p role="status">
            {members.length} of {max} members selected
          </p>
        </>
      )}
      {section === "medical" && (
        <p className="customer-callout">
          Choose from the sample scenarios for each member. Use fictional
          information only.
        </p>
      )}
      {groupIssue && (
        <p className="customer-field-error" role="alert">
          {groupIssue}
        </p>
      )}
      {members.map(({ rowId, values }, index) => {
        const name = readable(relationship, values);
        const heading = "health-member-" + rowId;
        const questions =
          evaluateGroup(bundle, form, group, answers, values) ?? [];
        return (
          <section
            className="health-member"
            aria-labelledby={heading}
            key={rowId}
          >
            <div className="health-member-heading">
              <h3 id={heading}>
                {name} · Member {index + 1}
              </h3>
              {section === "relationship" && (
                <button
                  className="text-action"
                  type="button"
                  aria-label={
                    "Remove " + name.toLowerCase() + ", member " + (index + 1)
                  }
                  onClick={() =>
                    change(members.filter((member) => member.rowId !== rowId))
                  }
                >
                  Remove
                </button>
              )}
            </div>
            {section === "review" && (
              <dl className="customer-review">
                {questions
                  .filter(({ field }) => field.key !== relationship.key)
                  .map(({ field }) => (
                    <div key={field.key}>
                      <dt>{field.label}</dt>
                      <dd>{readable(field, values)}</dd>
                    </div>
                  ))}
              </dl>
            )}
            {(section === "information" || section === "medical") && (
              <div className="health-member-questions">
                {questions
                  .filter(({ field }) =>
                    healthMemberSections[section].includes(field.key),
                  )
                  .map((item) => {
                    const path = group.key + "/" + rowId + "/" + item.field.key;
                    return (
                      <Question
                        key={item.field.key}
                        {...item}
                        inputId={rowId + "-" + item.field.key}
                        answers={{ ...answers, ...values }}
                        issue={
                          issues.find(({ field }) => field === path)?.message
                        }
                        onChange={(key, value) => {
                          const next = { ...values };
                          if (value === undefined) delete next[key];
                          else next[key] = value;
                          const visible = new Set(
                            evaluateGroup(
                              bundle,
                              form,
                              group,
                              answers,
                              next,
                            )?.map(({ field }) => field.key),
                          );
                          change(
                            members.map((member) =>
                              member.rowId === rowId
                                ? {
                                    rowId,
                                    values: Object.fromEntries(
                                      Object.entries(next).filter(([key]) =>
                                        visible.has(key),
                                      ),
                                    ),
                                  }
                                : member,
                            ),
                          );
                        }}
                      />
                    );
                  })}
              </div>
            )}
          </section>
        );
      })}
    </div>
  );
}

function Editor({
  initial,
  refresh,
}: {
  initial: CustomerJourney;
  refresh: () => void;
}) {
  const [record, setRecord] = useState(initial);
  const [answers, setAnswers] = useState(initial.answers);
  const [groups, setGroups] = useState(initial.groupAnswers ?? {});
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState("");
  const [issues, setIssues] = useState<Choice[]>([]);
  const [needsReload, setNeedsReload] = useState(false);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const focusNext = useRef(false);
  const stepHeading = useRef<HTMLHeadingElement>(null);
  const lock = useRef(false);
  const questionnaire = record.questionnaire;
  const { bundle, form } = questionnaire;
  const step = form.steps[record.step];
  const active = evaluateForm(bundle, form, answers);
  const displayed = record.health
    ? active.filter(
        ({ field }) =>
          ![
            "synthetic_confirmation",
            "health_layered",
            "health_entry",
          ].includes(field.key),
      )
    : record.motor
      ? active.filter(({ field }) => field.key !== "synthetic_confirmation")
      : active;
  const groupSection = record.health
    ? ({ 0: "relationship", 1: "information", 4: "medical" } as const)[
        record.step as 0 | 1 | 4
      ]
    : undefined;
  const relevantSteps = form.steps
    .flatMap((item, index) =>
      !record.motor ||
      index === record.step ||
      item.groups.some(({ fields }) =>
        fields.some(({ field }) =>
          active.some((question) => question.field.key === field),
        ),
      )
        ? [{ index, label: item.label }]
        : [],
    )
    .concat({ index: form.steps.length, label: "Review" });
  const progress = relevantSteps.findIndex(
    ({ index }) => index === record.step,
  );
  const forward = relevantSteps[progress + 1]?.index ?? form.steps.length;
  const back = relevantSteps[progress - 1]?.index ?? 0;
  const next = "/account/journeys/" + record.id;
  const groupsChanged =
    JSON.stringify(groups) !== JSON.stringify(record.groupAnswers ?? {});
  const dirty =
    JSON.stringify(answers) !== JSON.stringify(record.answers) || groupsChanged;

  useEffect(() => {
    if (focusNext.current) {
      stepHeading.current?.focus();
      focusNext.current = false;
    }
  }, [record.step]);

  const handleFailure = useCallback(
    (error: unknown) => {
      if (error instanceof CustomerError) {
        if (error.status === 401) {
          window.location.replace(signInHref(next));
          return;
        }
        setIssues(error.issues);
        setNeedsReload(error.status === 409 || error.status === 404);
      }
      setFailure(messageOf(error));
    },
    [next],
  );

  const save = useCallback(
    async (target: number, exit = false) => {
      if (lock.current || needsReload || record.readOnly) return;
      if (!dirty && target === record.step) {
        if (exit) window.location.assign("/account");
        else setFailure("");
        return;
      }
      lock.current = true;
      setBusy(true);
      setFailure("");
      setIssues([]);
      try {
        const updated = await customerRequest<CustomerJourney>(
          "drafts/" + record.id,
          "PATCH",
          {
            ...delta(record.questionnaire, record.answers, answers),
            revision: record.revision,
            step: target,
            ...(groupsChanged && { groups }),
          },
        );
        focusNext.current = target !== record.step;
        setRecord(updated);
        setAnswers(updated.answers);
        setGroups(updated.groupAnswers ?? {});
        if (exit) window.location.assign("/account");
      } catch (error) {
        handleFailure(error);
      } finally {
        lock.current = false;
        setBusy(false);
      }
    },
    [answers, dirty, groups, groupsChanged, handleFailure, needsReload, record],
  );

  useEffect(() => {
    if (!dirty || busy || failure || record.readOnly) return;
    const timeout = window.setTimeout(() => void save(record.step), 700);
    return () => window.clearTimeout(timeout);
  }, [busy, dirty, failure, record.readOnly, record.step, save]);

  function update(key: string, answer: FormValue | undefined) {
    const changed = { ...answers };
    if (answer === undefined || (Array.isArray(answer) && !answer.length))
      delete changed[key];
    else changed[key] = answer;
    const available = clearInvalidSelections(bundle.fields, changed).values;
    const visible = new Set(
      evaluateForm(bundle, form, available).map(({ field }) => field.key),
    );
    setAnswers(
      Object.fromEntries(
        Object.entries(available).filter(([key]) => visible.has(key)),
      ),
    );
    setIssues([]);
    if (!needsReload) setFailure("");
  }

  async function cancel() {
    if (lock.current || needsReload) return;
    lock.current = true;
    setBusy(true);
    try {
      await customerRequest("drafts/" + record.id + "/cancel", "POST", {
        revision: record.revision,
      });
      window.location.replace("/account");
    } catch (error) {
      handleFailure(error);
      lock.current = false;
      setBusy(false);
    }
  }

  return (
    <>
      <Heading title={record.product}>
        <p>{record.plan} · Private draft</p>
      </Heading>
      {!record.readOnly && (
        <Steps
          labels={relevantSteps.map(({ label }) => label)}
          step={progress}
        />
      )}
      <section
        className="detail-panel customer-panel customer-journal"
        aria-labelledby="customer-step"
      >
        <div className="customer-step-heading">
          <h2 ref={stepHeading} tabIndex={-1} id="customer-step">
            {!record.readOnly && step ? step.label : "Review your draft"}
          </h2>
          {!record.readOnly && (
            <span className="customer-save-status" role="status">
              {busy
                ? "Saving…"
                : failure
                  ? "Changes need attention"
                  : dirty
                    ? "Unsaved changes"
                    : "All changes saved"}
            </span>
          )}
        </div>
        {record.readOnly && (
          <p className="customer-callout">
            <CircleAlert size={19} aria-hidden /> This plan or its requirements
            changed. Your original answers are available for review.
          </p>
        )}
        <Feedback message={failure} />
        {needsReload && (
          <button className="button outline" onClick={refresh}>
            Reload draft
          </button>
        )}
        {!record.readOnly && step ? (
          <fieldset
            className={
              record.motor || record.health
                ? "customer-questions motor-questions"
                : "customer-questions"
            }
            disabled={busy || needsReload}
          >
            <legend className="customer-visually-hidden">{step.label}</legend>
            {record.motor &&
              record.step === 0 &&
              (record.simulator?.registration ? (
                <RegistrationLookup
                  draftId={record.id}
                  registration={answers.motor_registration}
                  beginLookup={() => {
                    if (lock.current) return false;
                    lock.current = true;
                    setBusy(true);
                    return true;
                  }}
                  endLookup={() => {
                    lock.current = false;
                    setBusy(false);
                  }}
                  onFound={(filled) =>
                    setAnswers((current) =>
                      normalizeMotorRegistration(
                        String(current.motor_registration ?? ""),
                      ) === filled.motor_registration
                        ? { ...current, ...filled }
                        : current,
                    )
                  }
                />
              ) : (
                <p className="customer-callout motor-wide">
                  Choose the fictional details for your vehicle below.
                </p>
              ))}
            {record.motor && record.step === 1 && (
              <p className="customer-callout motor-wide">
                Previous policy details, claims and No Claim Bonus are
                unverified declarations.
              </p>
            )}
            {record.motor && record.step === 2 && (
              <p className="customer-callout motor-wide">
                Choose the cover and add-ons you’d like to explore.
              </p>
            )}
            {groupSection && (
              <HealthHousehold
                questionnaire={questionnaire}
                answers={answers}
                groups={groups}
                section={groupSection}
                issues={issues}
                onChange={(value) => {
                  setGroups(value);
                  setIssues([]);
                  if (!needsReload) setFailure("");
                }}
              />
            )}
            {record.health &&
              !groupSection &&
              issues.some(({ field }) => field === healthMembers) && (
                <p className="customer-field-error motor-wide">
                  {issues.find(({ field }) => field === healthMembers)?.message}
                </p>
              )}
            {step.groups
              .flatMap(({ fields }) =>
                fields.map(({ field }) =>
                  displayed.find((item) => item.field.key === field),
                ),
              )
              .map(
                (item) =>
                  item && (
                    <Question
                      key={item.field.key}
                      {...item}
                      answers={answers}
                      onChange={update}
                      issue={
                        issues.find(({ field }) => field === item.field.key)
                          ?.message
                      }
                    />
                  ),
              )}
          </fieldset>
        ) : (
          <>
            {record.health ? (
              <div className="customer-callout">
                <strong>
                  {record.health.readiness.state === "ready-for-quotation"
                    ? "Details ready for quotation"
                    : record.health.readiness.state === "invalid"
                      ? "Details need review"
                      : "Details incomplete"}
                </strong>
                <p>
                  {record.simulator?.quotation
                    ? "Review the fictional member and cover details before requesting prices."
                    : "Simulator quotation is unavailable for this draft. Your choices are saved as preferences."}
                </p>
              </div>
            ) : record.motor ? (
              <div className="customer-callout">
                <strong>
                  {record.motor.readiness.state === "ready-for-quotation"
                    ? "Details ready for quotation"
                    : record.motor.readiness.state === "invalid"
                      ? "Details need review"
                      : "Details incomplete"}
                </strong>
                <p>
                  {record.simulator?.quotation
                    ? "Review the vehicle and cover details before requesting prices."
                    : "Simulator quotation is unavailable for this draft. Your choices are saved as preferences."}
                </p>
                {record.motor.readiness.state === "ready-for-quotation" &&
                  record.motor.readiness.request.previousInsurance?.hasPolicy &&
                  record.motor.readiness.request.previousInsurance.breakIn && (
                    <p>
                      The declared policy has expired. A possible break in cover
                      was recorded.
                    </p>
                  )}
              </div>
            ) : (
              <p>
                {record.complete
                  ? "Your answers are complete for this sample."
                  : "Some sample questions still need an answer."}{" "}
                You can return to this draft from your account.
              </p>
            )}
            {record.health && (
              <HealthHousehold
                questionnaire={questionnaire}
                answers={answers}
                groups={groups}
                section="review"
                issues={[]}
                onChange={() => {}}
              />
            )}
            <dl className="customer-review">
              {displayed.map(({ field }) => (
                <div key={field.key}>
                  <dt>{field.label}</dt>
                  <dd>{readable(field, answers)}</dd>
                </div>
              ))}
            </dl>
            {record.simulator?.quotation &&
              record.complete &&
              !record.readOnly && (
                <SimulatorQuotes
                  key={record.revision}
                  draftId={record.id}
                  revision={record.revision}
                  disabled={dirty || busy || needsReload}
                  line={record.motor ? "motor" : "health"}
                />
              )}
          </>
        )}
        <div className="actions customer-actions">
          {record.readOnly ? (
            <Link className="button primary" href="/account">
              Back to saved journeys
            </Link>
          ) : (
            <>
              {step && (
                <button
                  className="button primary"
                  disabled={busy || needsReload}
                  onClick={() => void save(forward)}
                >
                  {forward === form.steps.length
                    ? "Review answers"
                    : "Continue"}{" "}
                  <ArrowRight size={18} aria-hidden />
                </button>
              )}
              <button
                className={step ? "button outline" : "button primary"}
                disabled={busy || needsReload}
                onClick={() => void save(record.step, true)}
              >
                <Save size={17} aria-hidden /> Save and exit
              </button>
              {record.step > 0 && (
                <button
                  className="button outline"
                  disabled={busy || needsReload}
                  onClick={() => void save(back)}
                >
                  <ArrowLeft size={17} aria-hidden /> Back
                </button>
              )}
            </>
          )}
        </div>
      </section>
      <div className="customer-cancel">
        {confirmCancel ? (
          <>
            <p>This will remove the draft from your saved journeys.</p>
            <div className="actions">
              <button
                className="button outline"
                disabled={busy || needsReload}
                onClick={() => void cancel()}
              >
                Confirm cancellation
              </button>
              <button
                className="button outline"
                disabled={busy}
                onClick={() => setConfirmCancel(false)}
              >
                Keep draft
              </button>
            </div>
          </>
        ) : (
          <button
            className="text-action"
            disabled={busy || needsReload}
            onClick={() => setConfirmCancel(true)}
          >
            Cancel draft
          </button>
        )}
      </div>
    </>
  );
}

export function Journey({ id }: { id: string }) {
  const state = useCustomerData<CustomerJourney>(
    "drafts/" + id,
    "/account/journeys/" + id,
  );
  if (!state.data) return <Loading {...state} />;
  return <Editor initial={state.data} refresh={state.retry} />;
}
