import { formatDate, formatDateTime, formatRelative } from '@/lib/format/datetime';

/**
 * A time in a list, in the house style (ADMIN_COMPONENT_SYSTEM, Dates): the IST date, with its
 * time unless `time` is false, written the same way on every row; "how long ago" is only a hint
 * beneath it, and only while it is still a count of days rather than the date again (UX-53).
 */
export function When({ value, time = true }: { value: string | null | undefined; time?: boolean }) {
  if (!value) return <span className="text-muted-foreground">—</span>;
  const date = formatDate(value);
  const hint = formatRelative(value);
  return (
    <time
      dateTime={value}
      title={time ? undefined : formatDateTime(value)}
      className="flex flex-col"
    >
      <span className="whitespace-nowrap">{time ? formatDateTime(value) : date}</span>
      {hint && hint !== date ? (
        <span className="text-xs whitespace-nowrap text-muted-foreground">{hint}</span>
      ) : null}
    </time>
  );
}
