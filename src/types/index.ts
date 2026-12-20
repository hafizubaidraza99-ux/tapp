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

export type TabKey = 'today' | 'timetable' | 'chat' | 'history' | 'profile';

export type StudentAttendanceStatus = 'present' | 'absent' | 'late';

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

export type UserRole = 'teacher' | 'parent';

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
  roll_no?: string | null;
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
}

export interface ParentMonthlyReport {
  month: string;
  children: ParentMonthlyReportChild[];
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

export interface ChatConversationItem {
  conversation_id: string;
  kind: string;
  title: string;
  last_message: string;
  last_at: string;
  unread_count: number;
}

export interface ChatListResult {
  success: boolean;
  chats: ChatConversationItem[];
  error?: string;
}

export interface ChatMessageItem {
  id: string;
  sender_name: string;
  body: string;
  created_at: string;
  is_mine?: boolean;
}

export interface ChatMessagesResult {
  success: boolean;
  messages: ChatMessageItem[];
  error?: string;
}

export interface ChatContactItem {
  id: string;
  name: string;
  subtitle?: string;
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







