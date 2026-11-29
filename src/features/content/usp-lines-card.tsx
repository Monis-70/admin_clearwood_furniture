'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';

import { FormAlert } from '@/components/patterns/form/form-alert';
import { useUnsavedChangesGuard } from '@/components/patterns/form/use-unsaved-changes-guard';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/surface';
import { notifySuccess } from '@/lib/notify';
import { mapServerErrors } from '@/lib/validation/server-errors';

import { contentApi, contentKeys, type SiteSettings } from './api';

const KEY = 'site.usp_lines';
const MAX_LINES = 20;
const MAX_LENGTH = 200;

interface Line {
  id: number;
  text: string;
}

function lineProblem(text: string): string | null {
  const trimmed = text.trim();
  if (!trimmed) return 'Write this line or remove it.';
  if (trimmed.length > MAX_LENGTH) return `Use at most ${MAX_LENGTH} characters.`;
  return null;
}

/** `site.usp_lines`: the short selling points the storefront shows, saved as one list. */
export function UspLinesCard({ lines, canEdit }: { lines: readonly string[]; canEdit: boolean }) {
  const queryClient = useQueryClient();
  const initial = lines.length > 0 ? lines : [''];
  const [draft, setDraft] = useState<Line[]>(() => initial.map((text, id) => ({ id, text })));
  const [checked, setChecked] = useState(false);
  const dirty = JSON.stringify(draft.map((line) => line.text)) !== JSON.stringify(initial);
  useUnsavedChangesGuard(dirty);

  const save = useMutation({
    mutationFn: (next: string[]) => contentApi.updateSettings({ [KEY]: next }),
    onSuccess: (saved, next) => {
      queryClient.setQueryData<SiteSettings>(contentKeys.settings(), (current) => ({
        ...current,
        [KEY]: saved[KEY] ?? next,
      }));
      notifySuccess('Selling-point lines saved');
    },
  });
  const server = mapServerErrors(save.error);

  const problems = draft.map((line) => (checked ? lineProblem(line.text) : null));
  const update = (id: number, text: string) =>
    setDraft((current) => current.map((line) => (line.id === id ? { ...line, text } : line)));
  const move = (index: number, by: -1 | 1) =>
    setDraft((current) => {
      const next = [...current];
      const [line] = next.splice(index, 1);
      next.splice(index + by, 0, line!);
      return next;
    });
  const submit = () => {
    setChecked(true);
    if (draft.some((line) => lineProblem(line.text))) return;
    save.mutate(draft.map((line) => line.text.trim()));
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Selling-point lines</CardTitle>
        <CardDescription>
          Short lines the storefront shows as selling points, such as &ldquo;Free delivery in
          Bengaluru&rdquo;. 1 to {MAX_LINES} lines, each up to {MAX_LENGTH} characters.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <FormAlert error={save.error} messages={server?.form ?? []} />
        {canEdit ? (
          <ol aria-label="Selling-point lines" className="flex flex-col gap-2">
            {draft.map((line, index) => {
              const problem = problems[index] ?? server?.fields[`${KEY}.${index}`] ?? null;
              const hint = `usp-line-${line.id}-problem`;
              return (
                <li key={line.id} className="flex flex-col gap-1">
                  <div className="flex items-center gap-1">
                    <Input
                      aria-label={`Line ${index + 1}`}
                      value={line.text}
                      maxLength={MAX_LENGTH}
                      aria-invalid={problem ? true : undefined}
                      aria-describedby={problem ? hint : undefined}
                      onChange={(event) => update(line.id, event.target.value)}
                    />
                    <Button
                      size="icon-sm"
                      variant="ghost"
                      aria-label={`Move line ${index + 1} up`}
                      disabled={index === 0}
                      onClick={() => move(index, -1)}
                    >
                      <ArrowUp aria-hidden />
                    </Button>
                    <Button
                      size="icon-sm"
                      variant="ghost"
                      aria-label={`Move line ${index + 1} down`}
                      disabled={index === draft.length - 1}
                      onClick={() => move(index, 1)}
                    >
                      <ArrowDown aria-hidden />
                    </Button>
                    <Button
                      size="icon-sm"
                      variant="ghost"
                      aria-label={`Remove line ${index + 1}`}
                      disabled={draft.length === 1}
                      onClick={() =>
                        setDraft((current) => current.filter((other) => other.id !== line.id))
                      }
                    >
                      <Trash2 aria-hidden />
                    </Button>
                  </div>
                  {problem ? (
                    <p id={hint} className="text-xs font-medium text-destructive">
                      {problem}
                    </p>
                  ) : null}
                </li>
              );
            })}
          </ol>
        ) : (
          <ol aria-label="Selling-point lines" className="list-decimal pl-5 text-sm">
            {lines.map((line, index) => (
              <li key={index}>{line}</li>
            ))}
          </ol>
        )}
        {canEdit ? (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Button
              variant="outline"
              disabled={draft.length >= MAX_LINES}
              onClick={() =>
                setDraft((current) => [
                  ...current,
                  { id: Math.max(-1, ...current.map((line) => line.id)) + 1, text: '' },
                ])
              }
            >
              <Plus aria-hidden />
              Add line
            </Button>
            <div className="flex gap-2">
              <Button
                variant="ghost"
                disabled={!dirty || save.isPending}
                onClick={() => {
                  setChecked(false);
                  setDraft(initial.map((text, id) => ({ id, text })));
                }}
              >
                Discard
              </Button>
              <Button disabled={!dirty} loading={save.isPending} onClick={submit}>
                Save lines
              </Button>
            </div>
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}
