import { useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { flushSync } from 'react-dom';
import i18n from '../i18n';
import { Button } from './Button';
import { Modal } from './Modal';

export type Stage = {
  title: string;
  content: ReactNode;
  // What the browser can't check by itself: returns what is wrong, or nothing.
  check?: () => string | undefined | Promise<string | undefined>;
};

// A form in steps. Any step can be opened from any other, once the current one
// is valid, and only the last one saves. Every step stays mounted, so that saving
// checks them all and opens the first one with something wrong.
export function Wizard({
  stages,
  start = 0,
  locked = false,
  busy,
  error,
  setError,
  onChange,
  finish,
  submitLabel,
  cancel,
  cancelLabel = i18n.t('Cancel'),
  children,
}: {
  stages: Stage[];
  start?: number;
  // Keeps the person on the current step, for example after part of it was saved.
  locked?: boolean;
  busy: boolean;
  error: string;
  setError: (message: string) => void;
  onChange?: () => void;
  finish: () => void | Promise<void>;
  submitLabel: string;
  cancel: () => void;
  cancelLabel?: string;
  children?: ReactNode;
}) {
  const [step, setStep] = useState(start);
  const checking = useRef(false);
  const form = useRef<HTMLFormElement>(null);
  const last = step === stages.length - 1;
  const stageElement = (index: number) => form.current?.querySelector<HTMLElement>(`[data-stage="${index}"]`);

  async function valid(index: number) {
    const field = stageElement(index)?.querySelector<HTMLInputElement>(':is(input, select, textarea):invalid');
    if (field) {
      flushSync(() => setStep(index));
      field.reportValidity();
      return false;
    }
    const problem = await stages[index].check?.();
    if (problem) {
      setStep(index);
      setError(problem);
    }
    return !problem;
  }
  async function run(work: () => Promise<void>) {
    if (busy || checking.current) return;
    setError('');
    checking.current = true;
    try {
      await work();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      checking.current = false;
    }
  }
  const goTo = (target: number) =>
    run(async () => {
      if (target === step || !(await valid(step))) return;
      flushSync(() => setStep(target));
      stageElement(target)?.focus();
    });

  return (
    <form
      ref={form}
      className="form"
      noValidate
      aria-busy={busy}
      onChange={() => {
        setError('');
        onChange?.();
      }}
      onSubmit={(e) => {
        e.preventDefault();
        if (!last) return void goTo(step + 1);
        void run(async () => {
          for (let i = 0; i < stages.length; i++) if (!(await valid(i))) return;
          await finish();
        });
      }}
    >
      {stages.length > 1 && (
        <ol className="wizard-steps">
          {stages.map((stage, i) => (
            <li key={stage.title}>
              <button
                type="button"
                aria-current={step === i ? 'step' : undefined}
                disabled={busy || (locked && step !== i)}
                onClick={() => void goTo(i)}
              >
                {i + 1}. {i18n.t(stage.title)}
              </button>
            </li>
          ))}
        </ol>
      )}
      {stages.map((stage, i) => (
        <fieldset
          key={stage.title}
          data-stage={i}
          className="wizard-stage"
          aria-label={i18n.t(stage.title)}
          tabIndex={-1}
          hidden={step !== i}
          disabled={busy}
        >
          {stage.content}
        </fieldset>
      ))}
      {children}
      {error && (
        <p className="err" role="alert">
          {error}
        </p>
      )}
      <Modal.Actions>
        <Button disabled={busy} onClick={cancel}>
          {cancelLabel}
        </Button>
        {step > 0 && !locked && (
          <Button disabled={busy} onClick={() => void goTo(step - 1)}>
            {i18n.t('Back')}
          </Button>
        )}
        <Button variant="primary" type="submit" disabled={busy}>
          {last ? submitLabel : i18n.t('Next')}
        </Button>
      </Modal.Actions>
    </form>
  );
}
