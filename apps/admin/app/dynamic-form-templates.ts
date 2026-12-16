import {
  mandatoryField,
  type CustomField,
  type FormBundle,
  type Placement,
} from "@insurance/contracts";

export function newField(key: string, label: string): CustomField {
  return {
    ...mandatoryField,
    key,
    label,
    type: "text",
    required: false,
    description: "",
    help: "",
  };
}

function field(
  key: string,
  label: string,
  input: Partial<CustomField>,
): CustomField {
  return { ...newField(key, label), required: true, ...input };
}
function choice(key: string, label: string, options: [string, string][]) {
  return field(key, label, {
    type: "single",
    options: options.map(([key, label]) => ({ key, label })),
  });
}
function group(label: string, ...items: (string | Placement)[]) {
  return {
    label,
    fields: items.map((item) =>
      typeof item === "string" ? { field: item } : item,
    ),
  };
}
function conditional(
  field: string,
  source: string,
  value: boolean | string,
): Placement {
  const rule = { source, operator: "equals" as const, value };
  return { field, visibleWhen: rule, requiredWhen: rule };
}
const help = "Enter a fictional token such as SYNTHETIC-101.";
export const sampleForms: FormBundle = {
  fields: [
    mandatoryField,
    field("vehicle_registration", "Vehicle registration number", { help }),
    choice("vehicle_category", "Vehicle category", [
      ["car", "Private car"],
      ["two_wheeler", "Two-wheeler"],
    ]),
    choice("vehicle_make", "Make reference", [["make_a", "Synthetic make A"]]),
    choice("vehicle_model", "Model reference", [
      ["model_a", "Synthetic model A"],
    ]),
    choice("vehicle_variant", "Variant reference", [
      ["variant_a", "Synthetic variant A"],
    ]),
    field("registration_year", "Registration year", {
      type: "integer",
      min: 1980,
      max: 2030,
    }),
    field("previous_insurance", "Previous insurance available?", {
      type: "boolean",
    }),
    field("previous_policy", "Previous policy reference", {
      required: false,
      help,
    }),
    field("previous_expiry", "Previous policy expiry date", {
      type: "date",
      required: false,
    }),
    choice("motor_coverage", "Coverage preference", [
      ["liability", "Third-party liability"],
      ["comprehensive", "Comprehensive"],
    ]),
    choice("health_coverage", "Coverage type", [
      ["individual", "Individual"],
      ["family", "Family"],
    ]),
    field("applicant_age", "Applicant age", {
      type: "integer",
      min: 0,
      max: 120,
    }),
    {
      ...choice("relationship", "Relationship to applicant", [
        ["partner", "Partner"],
        ["child", "Child"],
        ["parent", "Parent"],
      ]),
      required: false,
    },
    field("coverage_amount", "Coverage amount (INR minor units)", {
      type: "currency",
      min: 10000,
    }),
    field("existing_health_cover", "Existing health insurance?", {
      type: "boolean",
    }),
    field(
      "medical_disclosure",
      "Fictional prior condition disclosure required?",
      {
        type: "boolean",
        required: false,
        classification: "RESTRICTED",
        read: "protected",
        write: "protected",
        mask: true,
        export: "deny",
        help: "Answer for an invented scenario only.",
      },
    ),
    field(
      "ongoing_treatment",
      "Fictional ongoing treatment disclosure required?",
      {
        type: "boolean",
        required: false,
        classification: "RESTRICTED",
        read: "protected",
        write: "protected",
        mask: true,
        export: "deny",
        help: "Answer for an invented scenario only.",
      },
    ),
  ],
  forms: [
    {
      key: "motor_enquiry",
      label: "Motor insurance enquiry",
      retired: false,
      steps: [
        {
          label: "Vehicle",
          groups: [
            group(
              "Registration",
              "vehicle_registration",
              "vehicle_category",
              "registration_year",
            ),
            group(
              "Vehicle references",
              "vehicle_make",
              "vehicle_model",
              "vehicle_variant",
            ),
          ],
        },
        {
          label: "Insurance",
          groups: [
            group(
              "Cover history",
              "previous_insurance",
              conditional("previous_policy", "previous_insurance", true),
              conditional("previous_expiry", "previous_insurance", true),
              "motor_coverage",
            ),
            group("Confirmation", mandatoryField.key),
          ],
        },
      ],
    },
    {
      key: "health_enquiry",
      label: "Health insurance enquiry",
      retired: false,
      steps: [
        {
          label: "People",
          groups: [
            group(
              "Applicant",
              "health_coverage",
              "applicant_age",
              conditional("relationship", "health_coverage", "family"),
              "coverage_amount",
            ),
          ],
        },
        {
          label: "Insurance",
          groups: [
            group(
              "Fictional cover history",
              "existing_health_cover",
              {
                field: "medical_disclosure",
                visibleWhen: {
                  source: "existing_health_cover",
                  operator: "equals",
                  value: true,
                },
              },
              {
                field: "ongoing_treatment",
                visibleWhen: {
                  source: "existing_health_cover",
                  operator: "equals",
                  value: true,
                },
              },
            ),
            group("Confirmation", mandatoryField.key),
          ],
        },
      ],
    },
  ],
};

export const familySample: FormBundle = {
  fields: [
    mandatoryField,
    field("family_cover", "Include family members?", { type: "boolean" }),
    choice("member_relationship", "Relationship", [
      ["partner", "Partner"],
      ["child", "Child"],
      ["parent", "Parent"],
    ]),
    field("member_age", "Age in years", { type: "integer", min: 0, max: 120 }),
    field("member_student", "Student in this fictional scenario?", {
      type: "boolean",
      required: false,
    }),
    field("member_private_reference", "Fictional private reference", {
      required: false,
      classification: "RESTRICTED",
      read: "protected",
      write: "protected",
      mask: true,
      help: "Use an invented token such as SYNTHETIC-101.",
    }),
  ],
  forms: [
    {
      key: "health_family",
      label: "Synthetic health family enquiry",
      retired: false,
      steps: [
        {
          label: "Household",
          groups: [group("Family cover", "family_cover", mandatoryField.key)],
        },
      ],
      repeating: [
        {
          key: "household",
          label: "Household members",
          minRows: 1,
          maxRows: 4,
          fields: [
            { field: "member_relationship" },
            { field: "member_age" },
            conditional("member_student", "member_relationship", "child"),
            { field: "member_private_reference" },
          ],
          visibleWhen: {
            source: "family_cover",
            operator: "equals",
            value: true,
          },
        },
      ],
    },
  ],
};
