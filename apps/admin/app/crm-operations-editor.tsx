"use client";

import {
  approvalOperations,
  workPriorities,
  type CrmOperations,
} from "@insurance/contracts";
type Option = { id: string; name: string };
type Approval = CrmOperations["approvals"][number];
type Queue = CrmOperations["queues"][number];
type Exception = CrmOperations["exceptions"][number];
const operations: Record<Approval["operation"], string> = {
  "assign-lead": "Reassign lead",
  "review-duplicate": "Review duplicate",
  "correct-duplicate": "Correct duplicate decision",
};

function Scope({
  units,
  value,
  change,
}: {
  units: Option[];
  value: string | null;
  change: (id: string | null) => void;
}) {
  return (
    <label>
      Branch scope
      <select
        value={value ?? ""}
        onChange={(event) => change(event.target.value || null)}
      >
        <option value="">Organization</option>
        {units.map(({ id, name }) => (
          <option value={id} key={id}>
            {name}
          </option>
        ))}
      </select>
    </label>
  );
}
function Remove({ label, run }: { label: string; run: () => void }) {
  return (
    <button type="button" className="button" onClick={run}>
      {label}
    </button>
  );
}
function replace<T>(items: T[], index: number, value: T) {
  return items.map((item, position) => (position === index ? value : item));
}

export function CrmOperationsEditor({
  value,
  units,
  roles,
  update,
}: {
  value: CrmOperations;
  units: Option[];
  roles: Option[];
  update: (value: CrmOperations) => void;
}) {
  const setApproval = (index: number, patch: Partial<Approval>) =>
    update({
      ...value,
      approvals: replace(value.approvals, index, {
        ...value.approvals[index]!,
        ...patch,
      }),
    });
  const setQueue = (index: number, patch: Partial<Queue>) =>
    update({
      ...value,
      queues: replace(value.queues, index, {
        ...value.queues[index]!,
        ...patch,
      }),
    });
  const setException = (index: number, patch: Partial<Exception>) =>
    update({
      ...value,
      exceptions: replace(value.exceptions, index, {
        ...value.exceptions[index]!,
        ...patch,
      }),
    });
  const rule = value.enquiryCorrection;
  const eligibleQueues = value.queues.filter(({ unitId }) => !unitId);
  const queueOptions = value.queues.map(({ key, label }, index) => (
    <option value={key} key={index}>
      {label || key}
    </option>
  ));
  return (
    <>
      <section className="panel stack" aria-label="Approval workflow editor">
        <h2>Approval workflows</h2>
        <p className="help">
          Steps run in the order shown. Every decision requires fresh MFA and an
          eligible reviewer independent of the maker.
        </p>
        {value.approvals.map((item, index) => (
          <fieldset className="panel stack" key={index}>
            <legend>Workflow {index + 1}</legend>
            <div className="configuration-compare">
              <label>
                Operation
                <select
                  value={item.operation}
                  onChange={(event) =>
                    setApproval(index, {
                      operation: event.target.value as Approval["operation"],
                      condition: "ALWAYS",
                    })
                  }
                >
                  {approvalOperations.map((operation) => (
                    <option key={operation} value={operation}>
                      {operations[operation]}
                    </option>
                  ))}
                </select>
              </label>
              <Scope
                units={units}
                value={item.unitId}
                change={(unitId) => setApproval(index, { unitId })}
              />
              <label>
                Required when
                <select
                  value={item.condition}
                  onChange={(event) =>
                    setApproval(index, {
                      condition: event.target.value as Approval["condition"],
                    })
                  }
                >
                  <option value="ALWAYS">Always</option>
                  {item.operation === "assign-lead" && (
                    <>
                      <option value="CROSS_UNIT">
                        Destination branch changes
                      </option>
                      <option value="HIGH_PRIORITY">
                        Lead is high priority
                      </option>
                    </>
                  )}
                </select>
              </label>
              <label>
                Review window (hours)
                <input
                  type="number"
                  min={1}
                  max={720}
                  value={item.expiresHours}
                  onChange={(event) =>
                    setApproval(index, {
                      expiresHours: Number(event.target.value),
                    })
                  }
                />
              </label>
            </div>
            <label>
              <input
                type="checkbox"
                checked={item.evidenceRequired}
                onChange={(event) =>
                  setApproval(index, { evidenceRequired: event.target.checked })
                }
              />{" "}
              Require evidence reference
            </label>
            {item.steps.map((step, position) => (
              <fieldset className="panel stack" key={position}>
                <legend>Step {position + 1}</legend>
                <div className="configuration-compare">
                  <label>
                    Step name
                    <input
                      maxLength={80}
                      value={step.label}
                      onChange={(event) =>
                        setApproval(index, {
                          steps: replace(item.steps, position, {
                            ...step,
                            label: event.target.value,
                          }),
                        })
                      }
                    />
                  </label>
                  <label>
                    Approver role
                    <select
                      value={step.roleId}
                      onChange={(event) =>
                        setApproval(index, {
                          steps: replace(item.steps, position, {
                            ...step,
                            roleId: event.target.value,
                          }),
                        })
                      }
                    >
                      <option value="">Choose a role</option>
                      {roles.map(({ id, name }) => (
                        <option value={id} key={id}>
                          {name}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
                <div className="actions">
                  {position > 0 && (
                    <button
                      type="button"
                      className="button"
                      onClick={() => {
                        const steps = item.steps.slice();
                        [steps[position - 1], steps[position]] = [
                          steps[position]!,
                          steps[position - 1]!,
                        ];
                        setApproval(index, { steps });
                      }}
                    >
                      Move step up
                    </button>
                  )}
                  {item.steps.length > 1 && (
                    <Remove
                      label="Remove step"
                      run={() =>
                        setApproval(index, {
                          steps: item.steps.filter(
                            (_, slot) => slot !== position,
                          ),
                        })
                      }
                    />
                  )}
                </div>
              </fieldset>
            ))}
            <div className="actions">
              {item.steps.length < 5 && (
                <button
                  type="button"
                  className="button"
                  onClick={() =>
                    setApproval(index, {
                      steps: [...item.steps, { label: "", roleId: "" }],
                    })
                  }
                >
                  Add approval step
                </button>
              )}
              <Remove
                label="Remove workflow"
                run={() =>
                  update({
                    ...value,
                    approvals: value.approvals.filter(
                      (_, slot) => slot !== index,
                    ),
                  })
                }
              />
            </div>
          </fieldset>
        ))}
        {value.approvals.length < 40 && (
          <div className="actions">
            <button
              type="button"
              className="button"
              onClick={() =>
                update({
                  ...value,
                  approvals: [
                    ...value.approvals,
                    {
                      operation: "assign-lead",
                      unitId: null,
                      condition: "ALWAYS",
                      expiresHours: 72,
                      evidenceRequired: false,
                      steps: [{ label: "", roleId: "" }],
                    },
                  ],
                })
              }
            >
              Add approval workflow
            </button>
          </div>
        )}
      </section>
      <section className="panel stack" aria-label="Work queue editor">
        <h2>Work queues</h2>
        {value.queues.map((queue, index) => (
          <fieldset className="panel stack" key={index}>
            <legend>{queue.label || "New queue"}</legend>
            <div className="configuration-compare">
              <label>
                Queue name
                <input
                  maxLength={80}
                  value={queue.label}
                  onChange={(event) =>
                    setQueue(index, { label: event.target.value })
                  }
                />
              </label>
              <label>
                Queue key
                <input
                  maxLength={64}
                  value={queue.key}
                  onChange={(event) =>
                    setQueue(index, { key: event.target.value })
                  }
                />
              </label>
              <Scope
                units={units}
                value={queue.unitId}
                change={(unitId) => setQueue(index, { unitId })}
              />
              <label>
                Category keys (comma separated)
                <input
                  value={queue.categories.join(",")}
                  onChange={(event) =>
                    setQueue(index, {
                      categories: event.target.value.split(","),
                    })
                  }
                />
              </label>
            </div>
            <div className="actions">
              <Remove
                label="Remove queue"
                run={() =>
                  update({
                    ...value,
                    queues: value.queues.filter((_, slot) => index !== slot),
                  })
                }
              />
            </div>
          </fieldset>
        ))}
        {value.queues.length < 30 && (
          <div className="actions">
            <button
              type="button"
              className="button"
              onClick={() =>
                update({
                  ...value,
                  queues: [
                    ...value.queues,
                    { key: "", label: "", unitId: null, categories: [] },
                  ],
                })
              }
            >
              Add work queue
            </button>
          </div>
        )}
        <label>
          <input
            type="checkbox"
            checked={rule !== null}
            onChange={(event) =>
              update({
                ...value,
                enquiryCorrection: event.target.checked
                  ? {
                      queueKey: "",
                      category: "",
                      priority: "NORMAL",
                      dueHours: 24,
                    }
                  : null,
              })
            }
          />{" "}
          Assign a correction task when an enquiry draft is incomplete
        </label>
        {rule && (
          <div className="configuration-compare">
            <label>
              Correction queue
              <select
                value={rule.queueKey}
                onChange={(event) =>
                  update({
                    ...value,
                    enquiryCorrection: {
                      ...rule,
                      queueKey: event.target.value,
                      category: "",
                    },
                  })
                }
              >
                <option value="">Choose an organization queue</option>
                {eligibleQueues.map(({ key, label }, index) => (
                  <option value={key} key={index}>
                    {label || key}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Correction category
              <select
                value={rule.category}
                onChange={(event) =>
                  update({
                    ...value,
                    enquiryCorrection: {
                      ...rule,
                      category: event.target.value,
                    },
                  })
                }
              >
                <option value="">Choose a category</option>
                {eligibleQueues
                  .find(({ key }) => key === rule.queueKey)
                  ?.categories.map((category, index) => (
                    <option key={index}>{category}</option>
                  ))}
              </select>
            </label>
            <label>
              Priority
              <select
                value={rule.priority}
                onChange={(event) =>
                  update({
                    ...value,
                    enquiryCorrection: {
                      ...rule,
                      priority: event.target.value as typeof rule.priority,
                    },
                  })
                }
              >
                {workPriorities.map((priority) => (
                  <option key={priority}>{priority}</option>
                ))}
              </select>
            </label>
            <label>
              Due in hours
              <input
                type="number"
                min={1}
                max={720}
                value={rule.dueHours}
                onChange={(event) =>
                  update({
                    ...value,
                    enquiryCorrection: {
                      ...rule,
                      dueHours: Number(event.target.value),
                    },
                  })
                }
              />
            </label>
          </div>
        )}
      </section>
      <section className="panel stack" aria-label="Exception category editor">
        <h2>Exception categories</h2>
        {value.exceptions.map((item, index) => (
          <fieldset className="panel stack" key={index}>
            <legend>{item.label || "New exception category"}</legend>
            <div className="configuration-compare">
              <label>
                Category name
                <input
                  maxLength={80}
                  value={item.label}
                  onChange={(event) =>
                    setException(index, { label: event.target.value })
                  }
                />
              </label>
              <label>
                Category key
                <input
                  value={item.key}
                  onChange={(event) =>
                    setException(index, { key: event.target.value })
                  }
                />
              </label>
              <label>
                Assigned queue
                <select
                  value={item.queueKey}
                  onChange={(event) =>
                    setException(index, { queueKey: event.target.value })
                  }
                >
                  <option value="">Choose a queue</option>
                  {queueOptions}
                </select>
              </label>
              <label>
                Recovery operation
                <select
                  value={item.operation}
                  onChange={(event) => {
                    const operation = event.target
                      .value as Exception["operation"];
                    setException(index, {
                      operation,
                      maxAttempts: operation === "MANUAL_ONLY" ? 0 : 1,
                    });
                  }}
                >
                  <option value="MANUAL_ONLY">Manual review</option>
                  <option value="ENQUIRY_CORRECTION">
                    Reconcile enquiry correction task
                  </option>
                </select>
              </label>
              {item.operation === "ENQUIRY_CORRECTION" && (
                <label>
                  Maximum attempts
                  <input
                    type="number"
                    min={1}
                    max={3}
                    value={item.maxAttempts}
                    onChange={(event) =>
                      setException(index, {
                        maxAttempts: Number(event.target.value),
                      })
                    }
                  />
                </label>
              )}
            </div>
            <div className="actions">
              <Remove
                label="Remove exception category"
                run={() =>
                  update({
                    ...value,
                    exceptions: value.exceptions.filter(
                      (_, slot) => slot !== index,
                    ),
                  })
                }
              />
            </div>
          </fieldset>
        ))}
        {value.exceptions.length < 20 && (
          <div className="actions">
            <button
              type="button"
              className="button"
              onClick={() =>
                update({
                  ...value,
                  exceptions: [
                    ...value.exceptions,
                    {
                      key: "",
                      label: "",
                      queueKey: "",
                      operation: "MANUAL_ONLY",
                      maxAttempts: 0,
                    },
                  ],
                })
              }
            >
              Add exception category
            </button>
          </div>
        )}
      </section>
    </>
  );
}
