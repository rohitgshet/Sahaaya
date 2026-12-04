/**
 * Deterministic plain-language complaint letter composer (no AI).
 * By default withholds the patient's name for privacy unless includePatientName is true.
 */

const CATEGORY_LABELS = {
  assistive_device_damaged_or_lost: "Assistive device damaged or lost",
  assistive_device_not_delivered: "Assistive device not delivered",
  supply_or_service_problem: "Supply or service problem",
  facility_or_access_problem: "Facility or access problem",
  entitlement_or_document_problem: "Entitlement or document problem",
  other: "Other service issue",
};

const DEVICE_LABELS = {
  hearing_aid: "Hearing aid",
  wheelchair: "Wheelchair",
  spectacles: "Spectacles",
  walking_aid: "Walking aid",
  other_device: "Other assistive device",
};

export function composeIssueLetter({
  referenceNo = "ISS-0001",
  category = "assistive_device_damaged_or_lost",
  deviceType = "",
  problem = "",
  description = "",
  householdCode = "",
  village = "",
  patientName = "",
  includePatientName = false,
  authorityName = "Concerned Authority",
  priority = "normal",
}) {
  const catLabel = CATEGORY_LABELS[category] || category;
  const devLabel = deviceType ? DEVICE_LABELS[deviceType] || deviceType : "";

  const beneficiaryLine =
    includePatientName && patientName
      ? `Beneficiary: ${patientName} (Household ${householdCode || "N/A"}, ${village || "Area N/A"})`
      : `Beneficiary: Household ${householdCode || "N/A"}, ${village || "Area N/A"} (beneficiary details available from the reporting health worker)`;

  const itemLine = devLabel
    ? `Equipment / Item: ${devLabel}${problem ? ` — ${problem}` : ""}`
    : problem
    ? `Reported Problem: ${problem}`
    : "";

  const lines = [
    `To: ${authorityName}`,
    `Subject: Service / Equipment Issue Report (${referenceNo})`,
    "",
    "Dear Sir/Madam,",
    "",
    `I am writing to report a community health service issue under category "${catLabel}" (Priority: ${priority.toUpperCase()}).`,
    "",
    beneficiaryLine,
    itemLine,
    description ? `Details: ${description}` : "",
    "",
    "Kindly review this request and share an update or next steps with the reporting health worker.",
    "",
    "Thank you,",
    "Community Health Worker (SAHAAYA Prototype)",
  ];

  return lines.filter((l, idx) => l !== "" || (idx > 0 && lines[idx - 1] !== "")).join("\n");
}
