export type AttendanceStatus = 'present' | 'absent' | 'late' | 'pending' | 'no_reply';
export type AttendanceSource = 'app' | 'whatsapp' | 'admin' | 'system';
export type CoverStatus = 'uncovered' | 'covered';

export interface School {
  id: string;
  name: string;
  timezone: string; // e.g. "Asia/Karachi", "UTC"
  created_at?: string;
}

export interface SchoolSettings {
  id?: string;
  school_id: string;
  send_time: string; // e.g. "07:00"
  reminder_minutes?: number; // e.g. 30
  cutoff_time: string; // e.g. "08:00"
  vacation_start: string | null;
  vacation_end: string | null;
  vacation_message: string | null;
  vacation_attendance_required: boolean;
  no_reply_stays_no_reply?: boolean;
  created_at?: string;
}

export interface SchoolFunctions {
  teacher_attendance: boolean;
  student_attendance: boolean;
  fees: boolean;
  announcements: boolean;
  absent_alert: boolean;
  monthly_report: boolean;
}

export const DEFAULT_SCHOOL_FUNCTIONS: SchoolFunctions = {
  teacher_attendance: true,
  student_attendance: true,
  fees: true,
  announcements: true,
  absent_alert: true,
  monthly_report: true,
};

export interface Teacher {
  id: string;
  school_id: string;
  name: string;
  whatsapp_number: string;
  pin_hash?: string;
  is_head_teacher?: boolean;
  class_id?: string;
  created_at?: string;
  school?: School;
}

export interface TeacherActivationCode {
  id: string;
  school_id: string;
  teacher_id: string;
  code_hash: string;
  is_used: boolean;
  used_at?: string | null;
  created_at: string;
}

export interface ClassItem {
  id: string;
  school_id: string;
  name: string;
  head_teacher_id?: string;
}

export interface Subject {
  id: string;
  school_id: string;
  name: string;
  code?: string;
}

export interface Period {
  id: string;
  school_id: string;
  period_number: number;
  name?: string;
  start_time: string; // "08:15"
  end_time: string;   // "09:00"
}

export interface TimetableEntry {
  id: string;
  school_id: string;
  class_id: string;
  teacher_id: string;
  subject_id: string;
  period_id: string;
  weekday: number; // 0=Sunday, 1=Monday, etc.
  class?: ClassItem;
  subject?: Subject;
  period?: Period;
  teacher?: Teacher;
}

export interface DailyTimetableItem {
  id: string;
  school_id: string;
  date: string; // YYYY-MM-DD
  timetable_entry_id: string;
  original_teacher_id: string;
  covering_teacher_id?: string | null;
  cover_status: CoverStatus;
  status?: string;
  timetable_entry?: TimetableEntry;
  covering_teacher?: Teacher;
  original_teacher?: Teacher;
}

export interface AttendanceRecord {
  id: string;
  school_id: string;
  teacher_id: string;
  date: string; // YYYY-MM-DD
  status: AttendanceStatus;
  source: AttendanceSource;
  created_at?: string;
  updated_at?: string;
  reply_at?: string;
}

export interface TeacherSession {
  teacherId: string;
  teacherName: string;
  whatsappNumber: string;
  schoolId: string;
  schoolName: string;
  schoolTimezone: string;
  workingDays?: string;
  isHeadTeacher: boolean;
  classId?: string;
  loginTime: string;
  pin?: string;
}

export type TabKey = 'today' | 'timetable' | 'head' | 'chat' | 'history' | 'profile';

export type ParentTabKey = 'home' | 'fees' | 'chat' | 'leave' | 'profile';

export type StudentAttendanceStatus = 'present' | 'absent' | 'late' | 'leave';

export interface ClassStudentRow {
  out_class_id: string;
  out_class_name: string;
  out_student_id: string;
  out_student_name: string;
  out_roll_no: string | null;
  out_status: StudentAttendanceStatus | null;
  out_marking_open?: boolean | null;
  out_window_start?: string | null;
  out_window_end?: string | null;
}

export interface ClassStudentItem {
  studentId: string;
  studentName: string;
  rollNo: string | null;
  status: StudentAttendanceStatus | null;
}

export interface ClassStudentGroup {
  classId: string;
  className: string;
  students: ClassStudentItem[];
}

export type UserRole = 'teacher' | 'parent' | 'head';

export type HeadTabKey =
  | 'home'
  | 'attendance'
  | 'teachers'
  | 'classes'
  | 'fees'
  | 'chat'
  | 'more';

export type HeadMoreSection =
  | 'menu'
  | 'announcements'
  | 'leave'
  | 'subjects'
  | 'timetable'
  | 'settings'
  | 'profile';

export interface HeadSession {
  headId: string;
  email: string;
  name: string;
  schoolId: string;
  schoolName: string;
  schoolTimezone: string;
  accessToken: string;
  expiresAt?: string;
  loginTime: string;
}

export interface ParentSession {
  parent_id: string;
  school_id: string;
  school_name: string;
  pin: string;
  phone?: string;
}

export interface RememberedParent {
  parent_id: string;
  school_id: string;
  school_name: string;
  phone?: string;
}

export interface ParentChild {
  student_id: string;
  student_name: string;
  class_id?: string;
  class_name: string;
  head_teacher_id?: string;
  remark?: string | null;
  roll_no?: string | null;
  school_id?: string;
  school_name?: string;
}

export interface ChildAttendanceRow {
  date: string; // YYYY-MM-DD
  status: StudentAttendanceStatus;
}

export type ParentFeeStatus = 'pending' | 'parent_done' | 'paid' | 'carried_forward';

export interface FeeChallanSection {
  name: string;
  amount: string | number;
}

export interface FeeChallanExtraField {
  label: string;
  value: string;
}

export interface ChildFeeChallan {
  challan_id: string;
  month: string; // YYYY-MM
  amount: string | number;
  challan_no: string;
  status: ParentFeeStatus;
  due_day: number | string | null;
  title: string;
  note: string;
  payment_line: string;
  school_name: string;
  student_name: string;
  class_name: string;
  sections: FeeChallanSection[] | null;
  extra_fields?: FeeChallanExtraField[];
  previous_dues: number;
  paid_at?: string | null;
  updated_at?: string | null;
  created_at?: string | null;
}

export interface AnnouncementItem {
  id: string;
  title: string;
  body: string;
  created_at: string;
}

export type ParentMonthlyReportFeeStatus = 'paid' | 'pending' | 'parent_done' | null;

export type ReportCardStatus = 'draft' | 'sent';

export interface StudentReportCard {
  id: string;
  student_id: string;
  class_id: string;
  teacher_id: string;
  student_name?: string;
  class_name?: string;
  teacher_name?: string;
  month: number; // 1..12
  year: number; // e.g. 2026
  period_key: string; // YYYY-MM
  performance_percent: number; // integer 0..100
  remarks: string;
  status: ReportCardStatus;
  sent_at: string | null;
  sent_snapshot_percent?: number | null;
  sent_snapshot_remarks?: string | null;
  has_unsent_changes?: boolean;
  created_at?: string;
  updated_at?: string;
}

export interface StudentReportCardsResult {
  ok: boolean;
  report_cards: StudentReportCard[];
  error?: string;
  notDeployed?: boolean;
  unauthorized?: boolean;
}

export interface SaveReportCardResult {
  ok: boolean;
  report_card?: StudentReportCard;
  error?: string;
  notDeployed?: boolean;
}

export interface SendReportCardResult {
  ok: boolean;
  report_card?: StudentReportCard;
  alreadySent?: boolean;
  pushDispatched?: boolean;
  error?: string;
  notDeployed?: boolean;
}

export interface ParentMonthlyReportChild {
  student_id: string;
  student_name: string;
  class_name: string;
  month: string;
  present_days: number;
  absent_days: number;
  late_days: number;
  fee_status: ParentMonthlyReportFeeStatus;
  fee_amount: string | number | null;
  remark: string | null;
  report_card?: StudentReportCard | null;
}

export interface ParentMonthlyReport {
  month: string;
  children: ParentMonthlyReportChild[];
  error?: string;
}

export interface ClassRemarkStudent {
  student_id: string;
  student_name: string;
  roll_no: string | null;
  remark: string | null;
}

export interface ClassRemarksResult {
  ok: boolean;
  is_head: boolean;
  class_name: string;
  month: string;
  students: ClassRemarkStudent[];
  error?: string;
}

export interface SavedAccount {
  role: UserRole;
  id: string;
  pin: string;
  name: string;
  schoolName: string;
  teacherSession?: TeacherSession;
  parentSession?: ParentSession;
  headSession?: HeadSession;
}

export type LeaveApplicationStatus = 'pending' | 'approved' | 'rejected';

export interface ParentLeaveApplication {
  id: string;
  student_id?: string | null;
  student_name: string;
  from_date: string;
  to_date: string;
  days: number;
  reason: string;
  status: LeaveApplicationStatus;
  created_at: string;
  decided_at?: string | null;
}

export interface ParentLeaveApplicationsResult {
  ok: boolean;
  max_days: number;
  approval_required: boolean;
  leave_receiver: string | null;
  applications: ParentLeaveApplication[];
  error?: string;
}

export interface ApplyStudentLeaveResult {
  ok: boolean;
  application_id?: string;
  status?: LeaveApplicationStatus;
  days?: number;
  errorCode?: string;
  max_days?: number;
  error?: string;
}

export interface ClassLeaveApplication {
  id: string;
  student_name: string;
  class_name: string;
  from_date: string;
  to_date: string;
  days: number;
  reason: string;
  status: LeaveApplicationStatus;
  created_at?: string | null;
}

export interface ClassLeaveApplicationsResult {
  ok: boolean;
  is_head: boolean;
  applications: ClassLeaveApplication[];
  error?: string;
}

export type TransferRequestStatus = 'pending' | 'accepted' | 'declined' | 'cancelled';

export interface TransferPeriodItem {
  daily_timetable_id: string;
  date: string;
  class_name: string;
  period_no: number;
  subject_name: string;
}

export interface TransferPeriodsResult {
  ok: boolean;
  periods: TransferPeriodItem[];
  error?: string;
}

export interface TransferTeacherOption {
  id: string;
  name: string;
}

export interface TransferTeachersResult {
  ok: boolean;
  teachers: TransferTeacherOption[];
  error?: string;
}

export interface IncomingTransferRequest {
  id: string;
  from_name: string;
  class_name: string;
  subject_name: string;
  date: string;
  period_no: number;
  status: TransferRequestStatus;
  created_at?: string | null;
}

export interface OutgoingTransferRequest {
  id: string;
  to_name: string;
  class_name: string;
  subject_name: string;
  date: string;
  period_no: number;
  status: TransferRequestStatus;
  created_at?: string | null;
  decided_at?: string | null;
}

export interface MyTransferRequestsResult {
  ok: boolean;
  incoming: IncomingTransferRequest[];
  outgoing: OutgoingTransferRequest[];
  error?: string;
}

export interface RequestPeriodTransferResult {
  ok: boolean;
  request_id?: string;
  errorCode?: string;
  error?: string;
}

export type ChatMediaType = 'image' | 'video';

export interface ChatConversationItem {
  conversation_id: string;
  kind: string;
  title: string;
  last_message: string;
  last_at: string;
  unread_count: number;
  other_id?: string;
  other_role?: string;
  other_phone?: string;
  peer_ids?: string[];
  peer_phones?: string[];
  last_media_type?: ChatMediaType | null;
  has_last_attachment?: boolean;
}

export interface ChatListResult {
  success: boolean;
  chats: ChatConversationItem[];
  error?: string;
}

export interface ChatMessageItem {
  id: string;
  sender_id?: string;
  sender_phone?: string;
  sender_name: string;
  sender_role?: string;
  body: string;
  created_at: string;
  is_mine?: boolean;
  media_url?: string | null;
  media_type?: ChatMediaType | null;
}

export interface ChatMessagesPeerHint {
  peerId?: string;
  peerRole?: string;
  peerName?: string;
  peerPhone?: string;
}

export interface ChatMessagesResult {
  success: boolean;
  messages: ChatMessageItem[];
  peerHint?: ChatMessagesPeerHint;
  error?: string;
}

export interface ChatMediaUploadResult {
  success: boolean;
  media_url?: string;
  media_type?: ChatMediaType;
  path?: string;
  error?: string;
  notEnabled?: boolean;
}

export interface ChatContactItem {
  id: string;
  name: string;
  subtitle?: string;
  role?: string;
  isHeadTeacher?: boolean;
  phone?: string;
  phones?: string[];
  altIds?: string[];
}

export interface ChatContactsResult {
  success: boolean;
  contacts: ChatContactItem[];
  error?: string;
}

export interface StartChatResult {
  success: boolean;
  conversation?: ChatConversationItem;
  error?: string;
}

export interface TeachingClassOption {
  class_id: string;
  class_name: string;
  subject_id: string;
  subject_name: string;
}

export interface TeachingClassesResult {
  success: boolean;
  classes: TeachingClassOption[];
  error?: string;
}

// ================================
// HEAD / PRINCIPAL MODELS
// ================================

export interface HeadDashboardStats {
  date: string;
  teachers_total: number;
  teachers_present: number;
  teachers_absent: number;
  teachers_late: number;
  teachers_no_reply: number;
  teachers_pending: number;
  students_total: number;
  students_present: number;
  students_absent: number;
  students_late: number;
  classes_total: number;
  fees_collected: number;
  fees_pending: number;
  fees_overdue: number;
  fees_total_challans?: number;
  fees_waiting_confirmation?: number;
  pending_leave_count: number;
  unread_chats_count: number;
}

export interface HeadTeacherAttendanceRow {
  id: string;
  name: string;
  phone: string;
  subject_name?: string;
  class_name?: string;
  status: AttendanceStatus;
  source?: string;
  reply_at?: string | null;
  note?: string | null;
}

export interface HeadClassAttendanceSummary {
  class_id: string;
  class_name: string;
  total_students: number;
  present_count: number;
  absent_count: number;
  late_count: number;
  unmarked_count: number;
}

export type TeacherCodeStatus = 'code_ready' | 'pin_set' | 'no_code';

export interface HeadTeacherItem {
  id: string;
  name: string;
  whatsapp_number: string;
  subject_name?: string;
  class_id?: string | null;
  class_name?: string;
  is_head_teacher: boolean;
  is_active: boolean;
  working_days?: number[];
  has_pin?: boolean;
  activation_code?: string | null;
  activation_code_status?: TeacherCodeStatus;
}

export interface HeadClassItem {
  id: string;
  name: string;
  head_teacher_id?: string | null;
  head_teacher_name?: string;
  student_count: number;
}

export type StudentParentStatus = 'joined' | 'code_ready' | 'no_code';

export interface HeadStudentItem {
  id: string;
  name: string;
  roll_no?: string | null;
  class_id: string;
  class_name?: string;
  parent_name?: string;
  parent_phone?: string;
  parent_joined?: boolean;
  has_parent_code?: boolean;
  parent_status?: StudentParentStatus;
  fee_status?: string | null;
  is_active: boolean;
}

export type FeePaymentMethod = 'cash' | 'bank' | 'jazzcash' | 'easypaisa';

export interface HeadClassFeeSection {
  id?: string;
  class_id: string;
  name: string;
  amount: number;
  sort_order: number;
}

export interface HeadFeeChallanDesign {
  fee_challan_title: string;
  fee_due_day: number;
  fee_payment_line: string;
  fee_challan_note: string;
  fee_challan_extra_fields: FeeChallanExtraField[];
  fee_auto_send_enabled: boolean;
  fee_auto_send_day: number;
}

export interface HeadFeeSummary {
  collected: number;
  pending: number;
  overdue: number;
  total_amount?: number;
  waiting_confirmation?: number;
  total_challans: number;
  paid_count: number;
  pending_count: number;
  parent_done_count: number;
  overdue_count: number;
}

export interface HeadFeeChallan {
  id: string;
  challan_no: string;
  student_id: string;
  student_name: string;
  class_id?: string;
  class_name: string;
  month: string;
  amount: number;
  previous_dues: number;
  total?: number;
  status: ParentFeeStatus | 'overdue';
  due_day: number | string | null;
  title: string;
  note: string;
  payment_line: string;
  school_name?: string;
  paid_at?: string | null;
  paid_amount?: number | null;
  paid_method?: string | null;
  sections: FeeChallanSection[] | null;
  extra_fields: FeeChallanExtraField[];
}

export interface HeadSchoolSettings {
  school_id: string;
  school_name: string;
  timezone: string;
  send_time: string;
  reminder_after_minutes: number;
  cutoff_time: string;
  keep_no_reply: boolean;
  student_marking_start: string | null;
  student_marking_end: string | null;
  cover_mode: 'subject' | 'class';
  cover_fallback: boolean;
  half_leave_requires_approval: boolean;
  vacation_start: string | null;
  vacation_end: string | null;
  vacation_message: string | null;
  vacation_attendance_required: boolean;
  paper_start: string | null;
  paper_end: string | null;
  paper_periods: number;
  paper_system_generated: boolean;
  leave_receiver: 'principal' | 'head_teacher';
  leave_max_days: number;
  leave_approval_required: boolean;
  absent_alert_enabled: boolean;
  monthly_report_enabled: boolean;
  fee_reminder_enabled: boolean;
  fn_teacher_attendance: boolean;
  fn_student_attendance: boolean;
  fn_fees: boolean;
  fn_announcements: boolean;
}

export type HeadAnnouncementAudience = 'all' | 'teachers' | 'parents';

export interface HeadAnnouncementItem {
  id: string;
  title: string;
  body: string;
  audience: HeadAnnouncementAudience;
  to_teachers?: boolean;
  to_parents?: boolean;
  created_at: string;
}

export interface HeadLeaveApplication {
  id: string;
  student_id?: string;
  student_name: string;
  class_name: string;
  parent_phone?: string;
  from_date: string;
  to_date: string;
  days: number;
  reason: string;
  status: LeaveApplicationStatus;
  created_at: string;
  decided_at?: string | null;
}

export interface HeadTimetableEntry {
  id: string;
  class_id?: string;
  teacher_id?: string;
  weekday?: number;
  date?: string;
  period_no: number;
  start_time?: string;
  end_time?: string;
  class_name: string;
  subject_name: string;
  teacher_name: string;
  covering_teacher_name?: string | null;
  is_cover?: boolean;
}

export interface HeadCoverEntry {
  id: string;
  date: string;
  period_no: number;
  class_name: string;
  subject_name: string;
  original_teacher_name: string;
  covering_teacher_name: string;
  status: string;
}

export interface HeadSubjectItem {
  id: string;
  name: string;
}

export interface HeadTeacherSubjectItem {
  id: string;
  class_id: string;
  class_name?: string;
  subject_id: string;
  subject_name?: string;
  teacher_id: string;
  teacher_name?: string;
}

export interface HeadPeriodTiming {
  period_number: number;
  start_time: string;
  end_time: string;
}

export interface HeadTimetableEditorSlot {
  period_number: number;
  subject_id: string | null;
  teacher_id: string | null;
  subject_name?: string;
  teacher_name?: string;
}

export interface HeadPaperGridCell {
  class_id: string;
  period_number: number;
  teacher_id: string | null;
}

export interface HeadPaperTimetableData {
  date: string;
  paper_system_generated: boolean;
  paper_periods: number;
  class_off_ids: string[];
  entries: HeadPaperGridCell[];
  default_entries: HeadPaperGridCell[];
}

export interface HeadHalfLeaveItem {
  id: string;
  teacher_id?: string;
  teacher_name: string;
  date: string;
  reason?: string;
  from_period?: number | null;
  half_type?: string | null;
  status: 'pending' | 'approved' | 'rejected';
  created_at?: string;
}

export interface HeadStudentAttendanceRow {
  student_id: string;
  student_name: string;
  roll_no?: string | null;
  status: 'present' | 'absent' | 'late' | 'unmarked';
}

export interface HeadStudentAttendanceRoster {
  class_id: string;
  date: string;
  present_count: number;
  absent_count: number;
  late_count: number;
  unmarked_count: number;
  students: HeadStudentAttendanceRow[];
}

export interface HeadWeekAttendanceTeacherRow {
  teacher_id: string;
  name: string;
  days: Record<string, AttendanceStatus>;
}

export interface HeadAttendanceWeekData {
  week_start: string;
  dates: string[];
  teachers: HeadWeekAttendanceTeacherRow[];
  derivedFromDaily?: boolean;
}








