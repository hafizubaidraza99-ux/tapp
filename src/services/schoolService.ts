import { gatewayGetSchoolSettings } from '../lib/supabase';
import { School, SchoolSettings } from '../types';

export async function getSchoolDetails(schoolId: string): Promise<{
  school: School | null;
  settings: SchoolSettings;
}> {
  const defaultSettings: SchoolSettings = {
    school_id: schoolId,
    send_time: '07:00',
    reminder_minutes: 30,
    cutoff_time: '08:00',
    vacation_start: null,
    vacation_end: null,
    vacation_message: null,
    vacation_attendance_required: false,
  };

  const defaultSchool: School = {
    id: schoolId,
    name: 'School',
    timezone: 'UTC',
    created_at: new Date().toISOString(),
  };

  if (!schoolId) {
    return {
      school: defaultSchool,
      settings: defaultSettings,
    };
  }

  try {
    const settingsRes = await gatewayGetSchoolSettings(schoolId);

    let settings = defaultSettings;
    if (settingsRes.data) {
      const raw = settingsRes.data as Partial<SchoolSettings>;
      const rawMessage = (raw as any).vacation_message;
      const vacationMessage =
        typeof rawMessage === 'string' && rawMessage.trim().length > 0
          ? rawMessage.trim()
          : null;
      const vacationAttendanceRequired =
        (raw as any).vacation_attendance_required === true;

      settings = {
        ...defaultSettings,
        ...raw,
        vacation_start: raw.vacation_start ? String(raw.vacation_start) : null,
        vacation_end: raw.vacation_end ? String(raw.vacation_end) : null,
        vacation_message: vacationMessage,
        vacation_attendance_required: vacationAttendanceRequired,
      };
    }

    return {
      school: {
        id: schoolId,
        name: (settingsRes.data as any)?.school_name || 'School',
        timezone: (settingsRes.data as any)?.timezone || 'UTC',
        created_at: new Date().toISOString(),
      },
      settings,
    };
  } catch (err) {
    console.warn('Error fetching school details:', err);
    return {
      school: defaultSchool,
      settings: defaultSettings,
    };
  }
}
