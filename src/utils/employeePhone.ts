type PhoneAnalysis = { kind: "empty" | "mobile" | "candidate" | "other"; nationalDigits: string };

function analyzePhone(value: string): PhoneAnalysis {
  const trimmed = value.trim();
  if (!trimmed) return { kind: "empty", nationalDigits: "" };
  const digits = trimmed.replace(/\D/g, "");
  if (/[^+\d\s().-]/.test(trimmed) && /^\+?\s*(?:63|09|9)/.test(trimmed)) {
    return { kind: "candidate", nationalDigits: "" };
  }
  const hasPhilippinePrefix = /^\+?\s*63/.test(trimmed);

  if (hasPhilippinePrefix) {
    if (!digits.startsWith("63")) return { kind: "other", nationalDigits: "" };
    let national = digits.slice(2);
    while (national.startsWith("63") && national.slice(2).startsWith("9")) national = national.slice(2);
    national = national.replace(/^0+/, "");
    if (!national) return { kind: "empty", nationalDigits: "" };
    if (!national.startsWith("9")) return { kind: "other", nationalDigits: "" };
    return { kind: /^9\d{9}$/.test(national) ? "mobile" : "candidate", nationalDigits: national };
  }

  const national = digits.replace(/^0+/, "");
  if (national.startsWith("9")) return { kind: /^9\d{9}$/.test(national) ? "mobile" : "candidate", nationalDigits: national };
  if (digits === "0") return { kind: "candidate", nationalDigits: "0" };
  return { kind: "other", nationalDigits: "" };
}

export function formatPhilippineMobile(value: string): string {
  const digits = value.replace(/\D/g, "");
  if (!digits) return "";
  return `+63 ${digits.slice(0, 3)}${digits.length > 3 ? ` ${digits.slice(3, 6)}` : ""}${digits.length > 6 ? ` ${digits.slice(6)}` : ""}`;
}

function formatNationalInput(digits: string): string {
  if (digits === "0") return "0";
  return `${digits.slice(0, 3)}${digits.length > 3 ? ` ${digits.slice(3, 6)}` : ""}${digits.length > 6 ? ` ${digits.slice(6)}` : ""}`;
}

export function prepareEmployeePhoneInput(value: string): { value: string; showPhilippinePrefix: boolean } {
  const analysis = analyzePhone(value);
  if (analysis.kind === "empty") return { value: "", showPhilippinePrefix: true };
  if (analysis.kind === "mobile" || analysis.kind === "candidate") {
    return { value: formatNationalInput(analysis.nationalDigits), showPhilippinePrefix: true };
  }
  return { value, showPhilippinePrefix: false };
}

export function employeePhoneForEditor(value: string | null | undefined): { value: string; showPhilippinePrefix: boolean } {
  if (!value?.trim()) return { value: "", showPhilippinePrefix: true };
  const analysis = analyzePhone(value);
  if (analysis.kind === "empty") return { value: "", showPhilippinePrefix: true };
  if (analysis.kind === "mobile") return { value: formatNationalInput(analysis.nationalDigits), showPhilippinePrefix: true };
  return { value, showPhilippinePrefix: false };
}

export function formatEmployeePhone(value: string | null | undefined): string {
  if (!value) return "";
  const analysis = analyzePhone(value);
  return analysis.kind === "mobile" ? formatPhilippineMobile(analysis.nationalDigits) : value;
}

export function canonicalizeEmployeePhone(value: string): { value: string | null; error: string | null } {
  const trimmed = value.trim();
  if (!trimmed) return { value: null, error: null };
  const analysis = analyzePhone(trimmed);
  if (analysis.kind === "empty") return { value: null, error: null };
  if (analysis.kind === "mobile") return { value: `+63${analysis.nationalDigits}`, error: null };
  if (analysis.kind === "candidate") return { value: null, error: "Enter a valid Philippine mobile number (09XXXXXXXXX or 9XXXXXXXXX)." };
  return { value: trimmed, error: null };
}
