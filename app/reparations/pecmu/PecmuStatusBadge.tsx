import {
  Activity, Archive, ArrowRight, CircleCheck, CircleHelp, CircleMinus, Clock, FileX,
  Hand, Pencil, Search, Send, type LucideIcon,
} from 'lucide-react';
import { pecmuStatusPresentation, type PecmuStatusCode } from '../services/pecmuWorkflowApi';
import type { FichePecmu } from '../services/pecmuApi';

const colors = {
  neutral: 'bg-slate-100 text-slate-700',
  blue: 'bg-primary/10 text-[#005d88]',
  amber: 'bg-amber-50 text-amber-800',
  green: 'bg-emerald-50 text-emerald-800',
  plum: 'bg-secondary/10 text-secondary',
  red: 'bg-[#fcece7] text-[#993b29]',
};
const pending = { Icon: Clock, color: colors.amber };
const styles: Record<PecmuStatusCode, { Icon: LucideIcon; color: string }> = {
  BROUILLON: { Icon: Pencil, color: colors.neutral },
  SOUMIS: { Icon: Send, color: colors.blue },
  CERTIFICATION_PENDING: pending,
  MEDICAL_DECISION_PENDING: pending,
  CONSENT_PENDING: pending,
  CLOSURE_PENDING: pending,
  READY_FOR_CARE: { Icon: CircleCheck, color: colors.green },
  IN_CARE: { Icon: Activity, color: colors.plum },
  TRANSFERRED: { Icon: ArrowRight, color: colors.blue },
  NOT_CERTIFIED: { Icon: FileX, color: colors.red },
  NOT_ELIGIBLE: { Icon: CircleMinus, color: colors.red },
  CONSENT_REFUSED: { Icon: Hand, color: colors.red },
  LOST_TO_FOLLOW_UP: { Icon: Search, color: colors.red },
  CLOSED: { Icon: Archive, color: colors.neutral },
};

type Props = {
  fiche: Pick<FichePecmu, 'status' | 'workflowStatus' | 'medicalStatus'>;
  currentStatus?: string;
};

export default function PecmuStatusBadge({ fiche, currentStatus }: Props) {
  const { code, label } = pecmuStatusPresentation(fiche.status, currentStatus ?? fiche.workflowStatus, fiche.medicalStatus);
  const { Icon, color } = code ? styles[code] : { Icon: CircleHelp, color: colors.neutral };
  return (
    <span className={`inline-flex max-w-full items-center gap-1.5 rounded-md px-2 py-1 text-xs font-semibold ${color}`}>
      <Icon size={14} className="shrink-0" aria-hidden="true" />
      {label}
    </span>
  );
}
