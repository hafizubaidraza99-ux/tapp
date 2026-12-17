import { gatewayRpc } from '../lib/supabase';
import { AnnouncementItem } from '../types';

function mapAnnouncementRows(data: unknown): AnnouncementItem[] {
  const rows = Array.isArray(data) ? data : [];
  const items: AnnouncementItem[] = [];

  rows.forEach((row: any) => {
    if (!row || typeof row !== 'object') return;
    const id = String(row.out_id ?? row.id ?? '').trim();
    const title = String(row.out_title ?? row.title ?? '').trim();
    const body = String(row.out_body ?? row.body ?? '').trim();
    const createdAt = String(row.out_created_at ?? row.created_at ?? '').trim();

    if (!title && !body) return;

    items.push({
      id: id || `${createdAt}-${title}`,
      title,
      body,
      created_at: createdAt,
    });
  });

  items.sort((a, b) => {
    const timeA = Date.parse(a.created_at);
    const timeB = Date.parse(b.created_at);
    if (!Number.isNaN(timeA) && !Number.isNaN(timeB)) {
      return timeB - timeA;
    }
    return b.created_at.localeCompare(a.created_at);
  });

  return items;
}

/**
 * Fetch teacher announcements:
 * Calls RPC get_my_announcements({ p_teacher_id, p_pin, p_limit: 20 }).
 */
export async function getMyAnnouncements(
  teacherId: string,
  pin: string
): Promise<{ announcements: AnnouncementItem[] }> {
  if (!teacherId || !pin) {
    return { announcements: [] };
  }

  try {
    const { data, error } = await gatewayRpc('get_my_announcements', {
      p_teacher_id: teacherId,
      p_pin: pin,
      p_limit: 20,
    });

    if (error) {
      console.warn('Could not load teacher announcements:', error);
      return { announcements: [] };
    }

    return { announcements: mapAnnouncementRows(data) };
  } catch (err) {
    console.warn('Error loading teacher announcements:', err);
    return { announcements: [] };
  }
}
