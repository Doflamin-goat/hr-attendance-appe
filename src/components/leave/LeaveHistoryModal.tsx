import { useState } from "react";
import { Badge, Button, EmptyState } from "../ui";
import { ServiceModal } from "../ServiceModal";
import { formatLeaveDate, formatLeaveRequestDuration, formatLeaveStatus, formatLeaveTime } from "../../utils/leaveRules";
import type { LeaveRequest } from "../../services/leaveService";

type Props = {
  employeeName: string;
  requests: LeaveRequest[];
  canEditAdjustments: boolean;
  currentUserId?: string;
  onClose: () => void;
  onChangeRequest: (request: LeaveRequest) => void;
};

export function LeaveHistoryModal({ employeeName, requests, canEditAdjustments, currentUserId, onClose, onChangeRequest }: Props) {
  const [decision, setDecision] = useState<LeaveRequest["status"] | "all">("all");
  const visibleRequests = decision === "all" ? requests : requests.filter((item) => item.status === decision);

  return <ServiceModal compact compactContent title="Leave History" subtitle={`${employeeName} · ${requests.length} ${requests.length === 1 ? "record" : "records"}`} onClose={onClose}>
    <div className="mb-3 flex justify-end">
      <label className="flex items-center gap-2 text-xs font-medium text-slate-600">
        Decision
        <select aria-label="Filter leave history by decision" value={decision} onChange={(event) => setDecision(event.target.value as LeaveRequest["status"] | "all")} className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-sm text-slate-800 outline-none focus:border-brand-500">
          <option value="all">All decisions</option>
          <option value="pending">Pending</option>
          <option value="approved">Approved</option>
          <option value="rejected">Declined / Rejected</option>
          <option value="cancelled">Cancelled</option>
        </select>
      </label>
    </div>
    {visibleRequests.length === 0 ? <EmptyState title="No leave requests" description={requests.length ? "No records match this decision." : "This employee has no recorded leave requests."} bordered={false} /> :
      <div className="space-y-2">
        {visibleRequests.map((item) => <article key={item.id} className="rounded-lg border border-slate-200 bg-white px-3 py-2.5">
          <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
            <div className="min-w-0">
              <p className="font-semibold text-slate-900">{formatLeaveDate(item.leaveDate)} <span className="ml-1 text-sm font-medium text-brand-700">{item.leaveType}</span></p>
              <p className="text-xs text-slate-500">{formatLeaveTime(item.startTime)}–{formatLeaveTime(item.endTime)} · {formatLeaveRequestDuration(item.leaveDate, item.startTime, item.endTime, item.durationMinutes)}</p>
            </div>
            <Badge tone={item.status === "approved" ? "success" : item.status === "rejected" ? "danger" : "warning"}>{formatLeaveStatus(item.status)}</Badge>
          </div>
          <p className="mt-1.5 break-words text-sm text-slate-700"><span className="font-medium text-slate-500">Reason:</span> {item.reason}</p>
          <details className="mt-1.5 text-xs text-slate-600">
            <summary className="w-fit cursor-pointer select-none font-medium text-brand-700 hover:underline">Details</summary>
            <div className="mt-2 grid gap-x-4 gap-y-1.5 sm:grid-cols-2">
              <p className="min-w-0 break-words"><span className="text-slate-500">Informed:</span> {item.informedParties.join(", ") || "Not recorded"}</p>
              <p><span className="text-slate-500">Submitted:</span> {formatLeaveDate(item.submittedAt.slice(0, 10))}</p>
              <p><span className="text-slate-500">Reviewed:</span> {item.reviewedAt ? formatLeaveDate(item.reviewedAt.slice(0, 10)) : "Not reviewed"}</p>
              <p><span className="text-slate-500">Attendance:</span> {item.attendanceClassification ? item.attendanceClassification === "excused" ? "Excused" : "Unexcused" : "Not recorded"}</p>
              <p className="min-w-0 break-words sm:col-span-2"><span className="text-slate-500">Review remarks:</span> {item.reviewRemarks || "Not recorded"}</p>
            </div>
          </details>
          {canEditAdjustments && (item.status === "approved" || item.status === "rejected" || item.status === "pending" && item.submittedBy === currentUserId) &&
            <div className="mt-2 flex justify-end"><Button size="sm" variant="danger" onClick={() => onChangeRequest(item)}>{item.status === "pending" ? "Cancel Request" : "Remove"}</Button></div>}
        </article>)}
      </div>}
  </ServiceModal>;
}
