import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Camera, Trash2, UserPlus, UserCog, X } from "lucide-react";
import { Button, Input, Select } from "../ui";
import { EmployeeAvatar } from "./EmployeeAvatar";
import { validateEmployeePhoto } from "../../services/employeeService";
import { canonicalizeEmployeePhone, employeePhoneForEditor, prepareEmployeePhoneInput } from "../../utils/employeePhone";
import { operationError } from "../../utils/operationFeedback";
import type {
  Employee,
  EmployeeInput,
  Employer,
  EmploymentStatus,
  HrScope,
  Workspace,
} from "../../services/employeeService";

type Mode = "add" | "edit";

type Props = {
  open: boolean;
  mode: Mode;
  defaultWorkspace?: Workspace | null;
  hrScope: HrScope;
  initial?: Employee | null;
  onClose: () => void;
  onSubmit: (input: EmployeeInput) => Promise<void>;
};

type FormState = {
  workspace: Workspace | "";
  employer: Employer | "";
  fullName: string;
  employeeNumber: string;
  department: string;
  position: string;
  jobTitle: string; birthDate: string; phone: string; email: string; address: string; employmentType: string; startDate: string;
  employmentStatus: EmploymentStatus;
};

function makeEmptyForm(defaultWorkspace?: Workspace | null): FormState {
  return {
    workspace: defaultWorkspace ?? "",
    employer: defaultWorkspace === "APP" ? "APP" : "WATTS APP",
    fullName: "",
    employeeNumber: "",
    department: "",
    position: "",
    jobTitle: "", birthDate: "", phone: "", email: "", address: "", employmentType: "", startDate: "",
    employmentStatus: "active",
  };
}

export function EmployeeFormModal({
  open,
  mode,
  defaultWorkspace,
  hrScope,
  initial,
  onClose,
  onSubmit,
}: Props) {
  const [form, setForm] = useState<FormState>(() =>
    makeEmptyForm(defaultWorkspace)
  );
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fullNameRef = useRef<HTMLInputElement>(null);
  const photoInputRef = useRef<HTMLInputElement>(null);
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [removePhoto, setRemovePhoto] = useState(false);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!open || typeof document === "undefined") return;

    const previousBodyOverflow = document.body.style.overflow;
    const previousHtmlOverflow = document.documentElement.style.overflow;

    document.body.style.overflow = "hidden";
    document.documentElement.style.overflow = "hidden";

    return () => {
      document.body.style.overflow = previousBodyOverflow;
      document.documentElement.style.overflow = previousHtmlOverflow;
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;

    if (mode === "edit" && initial) {
      setForm({
        workspace: initial.workspace,
        employer: initial.employer,
        fullName: initial.fullName ?? "",
        employeeNumber: initial.employeeNumber ?? "",
        department: initial.department ?? "",
        position: initial.position ?? "",
        jobTitle: initial.jobTitle ?? "", birthDate: initial.birthDate ?? "", phone: employeePhoneForEditor(initial.phone).value, email: initial.email ?? "", address: initial.address ?? "", employmentType: initial.employmentType ?? "", startDate: initial.startDate ?? "",
        employmentStatus: initial.employmentStatus ?? "active",
      });
    } else if (mode === "add" && initial) {
      setForm({
        workspace: defaultWorkspace ?? "",
        employer: initial.employer,
        fullName: initial.fullName ?? "",
        employeeNumber: initial.employeeNumber ?? "",
        department: initial.department ?? "",
        position: initial.position ?? "",
        jobTitle: initial.jobTitle ?? "", birthDate: initial.birthDate ?? "", phone: employeePhoneForEditor(initial.phone).value, email: initial.email ?? "", address: initial.address ?? "", employmentType: initial.employmentType ?? "", startDate: initial.startDate ?? "",
        employmentStatus: "active",
      });
    } else {
      setForm(makeEmptyForm(defaultWorkspace));
    }

    setError(null);
    setSubmitting(false);
    setPhotoFile(null);
    setRemovePhoto(false);
    setPreviewUrl(null);
  }, [open, mode, initial, defaultWorkspace]);

  useEffect(() => {
    if (!open) return;

    const id = window.requestAnimationFrame(() => {
      fullNameRef.current?.focus({ preventScroll: true });
    });

    return () => window.cancelAnimationFrame(id);
  }, [open]);

  useEffect(() => {
    if (!open) return;

    const handler = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !submitting) {
        onClose();
      }
    };

    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [open, onClose, submitting]);

  const title = mode === "add" ? "Add Employee" : "Edit Employee";
  const phoneInvalid = Boolean(error?.startsWith("Enter a valid Philippine mobile number"));

  const description =
    mode === "add"
      ? "Create a new employee record and assign the correct company."
      : "Update employee details, including the company they belong to.";

  const Icon = mode === "add" ? UserPlus : UserCog;

  const isValid = useMemo(
    () => form.fullName.trim().length > 0 && form.workspace.length > 0 && form.employer.length > 0,
    [form.fullName, form.workspace, form.employer]
  );

  const handleChange = <K extends keyof FormState>(
    key: K,
    value: FormState[K]
  ) => {
    setForm((prev) => ({ ...prev, [key]: value }));
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();

    if (!isValid || submitting) return;

    const phone = canonicalizeEmployeePhone(form.phone);
    if (phone.error) {
      setError(phone.error);
      return;
    }

    setSubmitting(true);
    setError(null);

    try {
      await onSubmit({
        workspace: form.workspace as Workspace,
        employer: form.employer as Employer,
        hrScope,
        fullName: form.fullName.trim(),
        employeeNumber: form.employeeNumber.trim() || null,
        department: form.department.trim() || null,
        position: form.position.trim() || null,
        jobTitle: form.jobTitle.trim() || (initial?.jobTitle ? null : undefined),
        birthDate: form.birthDate || (initial?.birthDate ? null : undefined),
        phone: phone.value ?? (initial?.phone ? null : undefined),
        email: form.email.trim() || (initial?.email ? null : undefined),
        address: form.address.trim() || (initial?.address ? null : undefined),
        employmentType: form.employmentType.trim() || (initial?.employmentType ? null : undefined),
        startDate: form.startDate || (initial?.startDate ? null : undefined),
        employmentStatus: form.employmentStatus,
        profilePhotoFile: photoFile,
        removeProfilePhoto: removePhoto,
      });

      onClose();
    } catch (err) {
      setError(operationError(err, "save this employee"));
    } finally {
      setSubmitting(false);
    }
  };

  const selectPhoto = (file?: File) => {
    if (!file) return;
    const validation = validateEmployeePhoto(file);
    if (validation) { setError(validation); return; }
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setPhotoFile(file);
    setPreviewUrl(URL.createObjectURL(file));
    setRemovePhoto(false);
    setError(null);
  };

  if (!open || typeof document === "undefined") return null;

  return createPortal(
    <div className="fixed inset-0 z-[90]" role="dialog" aria-modal="true">
      <div
        className="absolute inset-0 bg-black/50 backdrop-blur-sm"
        aria-hidden="true"
      />

      <div className="fixed inset-0 z-[100] flex items-center justify-center p-4">
        <form
          onSubmit={handleSubmit}
          className="ui-modal-in w-full max-h-[90vh] max-w-2xl rounded-2xl bg-white shadow-2xl border border-slate-200 overflow-hidden"
        >
          <div className="flex items-start justify-between gap-4 px-6 pt-6">
            <div className="flex items-start gap-3 min-w-0">
              <div className="w-10 h-10 rounded-lg bg-brand-50 text-brand-700 border border-brand-100 flex items-center justify-center flex-shrink-0">
                <Icon className="w-5 h-5" />
              </div>

              <div className="min-w-0">
                <h3 className="text-base font-semibold text-slate-900">
                  {title}
                </h3>
                <p className="mt-1 text-sm text-slate-600 leading-5">
                  {description}
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              className="text-slate-400 hover:text-slate-600 transition disabled:opacity-50"
              aria-label="Close"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          <div className="max-h-[70vh] space-y-4 overflow-y-auto px-6 py-5">
            <div className="flex items-center gap-4 rounded-xl border border-slate-200 bg-slate-50 p-3">
              {previewUrl ? <img src={previewUrl} alt="Selected profile preview" className="h-20 w-20 rounded-full border border-brand-100 object-cover" /> : <EmployeeAvatar employeeId={initial?.id} name={form.fullName || "Employee"} profilePhotoPath={removePhoto ? null : initial?.profilePhotoPath} size="lg" />}
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-slate-900">Profile Photo</p>
                <p className="mt-0.5 text-xs text-slate-500">Optional JPG, PNG, or WebP up to 2 MB.</p>
                <div className="mt-2 flex flex-wrap gap-2">
                  <input ref={photoInputRef} type="file" accept="image/jpeg,image/png,image/webp" className="hidden" onChange={(event) => selectPhoto(event.target.files?.[0])} />
                  <Button type="button" size="sm" variant="secondary" leftIcon={<Camera className="h-3.5 w-3.5" />} onClick={() => photoInputRef.current?.click()}>{initial?.profilePhotoPath || photoFile ? "Change Photo" : "Upload Photo"}</Button>
                  {(initial?.profilePhotoPath || photoFile) && <Button type="button" size="sm" variant="ghost" leftIcon={<Trash2 className="h-3.5 w-3.5" />} onClick={() => { if (previewUrl) URL.revokeObjectURL(previewUrl); setPreviewUrl(null); setPhotoFile(null); setRemovePhoto(Boolean(initial?.profilePhotoPath)); }}>Remove Photo</Button>}
                </div>
              </div>
            </div>
            <div className="space-y-4">
              <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">Basic Information</p>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="sm:col-span-2"><Input ref={fullNameRef} label="Full Name *" name="fullName" placeholder="Dela Cruz, Juan" value={form.fullName} onChange={(e) => handleChange("fullName", e.target.value)} required /></div>
                <Input label="Birthday" type="date" value={form.birthDate} onChange={(e) => handleChange("birthDate", e.target.value)} />
                <div className="w-full">
                  <label htmlFor="employee-phone" className="mb-1.5 block text-sm font-medium text-slate-700">Phone</label>
                  <div className={`flex h-10 items-center overflow-hidden rounded-lg border bg-surface focus-within:ring-2 ${phoneInvalid ? "border-danger-600 focus-within:border-danger-600 focus-within:ring-danger-100" : "border-border-strong focus-within:border-brand-500 focus-within:ring-brand-100"}`}>
                    {prepareEmployeePhoneInput(form.phone).showPhilippinePrefix && <span aria-hidden="true" className="border-r border-border px-3 text-sm text-slate-600">+63</span>}
                    <input id="employee-phone" name="phone" type="tel" autoComplete="tel" aria-label="Phone" value={form.phone} placeholder={prepareEmployeePhoneInput(form.phone).showPhilippinePrefix ? "9XX XXX XXXX" : "Phone number"} onChange={(event) => handleChange("phone", prepareEmployeePhoneInput(event.target.value).value)} className="h-full min-w-0 flex-1 border-0 bg-transparent px-3 text-sm text-slate-900 outline-none placeholder:text-slate-500 focus:ring-0" />
                  </div>
                </div>
                <Input label="Email" type="email" value={form.email} onChange={(e) => handleChange("email", e.target.value)} />
                <Input label="Address" value={form.address} onChange={(e) => handleChange("address", e.target.value)} />
              </div>
              <p className="pt-2 text-xs font-semibold uppercase tracking-wider text-slate-500">Employment Information</p>
              <div className="grid gap-3 sm:grid-cols-2">
                <Select label="Employer *" name="employer" value={form.employer} onChange={(e) => handleChange("employer", e.target.value as Employer | "")} required>
                  <option value="" disabled>Select employer...</option>
                  <option value="APP">APP</option><option value="WAIS">WAIS</option><option value="WATTS APP">WATTS APP</option><option value="M2B">M2B</option>
                </Select>
                <Input label="Department" value={form.department} onChange={(e) => handleChange("department", e.target.value)} />
                <Input label="Position" value={form.position} onChange={(e) => handleChange("position", e.target.value)} />
                <Input label="Start Date" type="date" value={form.startDate} onChange={(e) => handleChange("startDate", e.target.value)} />
              </div>
            </div>

            {error && (
              <div className="rounded-lg border border-danger-100 bg-danger-50 px-3 py-2 text-sm text-danger-700">
                {error}
              </div>
            )}
          </div>

          <div className="flex items-center justify-between gap-2 px-6 py-4 bg-slate-50 border-t border-slate-200">
            <p className="text-[11px] text-slate-500">
              <span className="text-danger-600">*</span> Required fields
            </p>

            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="secondary"
                onClick={onClose}
                disabled={submitting}
              >
                Cancel
              </Button>

              <Button
                type="submit"
                variant="primary"
                loading={submitting}
                disabled={!isValid || submitting}
              >
                {submitting
                  ? "Saving..."
                  : mode === "add"
                  ? "Add Employee"
                  : "Save Changes"}
              </Button>
            </div>
          </div>
        </form>
      </div>
    </div>,
    document.body
  );
}
