'use client';

import { forwardRef, useId, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react';
import { cn } from './cn';
import { field } from './styles';

interface FieldProps {
  label?: ReactNode;
  /** Help text under the field. */
  hint?: ReactNode;
  /** Validation message; marks the field invalid. */
  error?: ReactNode;
  /** Adds "Optional" beside the label. */
  optional?: boolean;
  className?: string;
  /** Renders the control; receives the ids to wire up. */
  children: (ids: { id: string; describedBy?: string; invalid: boolean }) => ReactNode;
}

/** Label, control, help and error, wired for screen readers. */
export function Field({ label, hint, error, optional, className, children }: FieldProps) {
  const id = useId();
  const hintId = hint ? `${id}-hint` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  const describedBy = [hintId, errorId].filter(Boolean).join(' ') || undefined;
  return (
    <div className={className}>
      {label && (
        <label htmlFor={id} className={field.label}>
          {label}
          {optional && <span className="ml-1.5 font-normal text-slate-400">Optional</span>}
        </label>
      )}
      {children({ id, describedBy, invalid: !!error })}
      {hint && !error && <p id={hintId} className={field.hint}>{hint}</p>}
      {error && <p id={errorId} className={field.error} role="alert">{error}</p>}
    </div>
  );
}

type InputProps = InputHTMLAttributes<HTMLInputElement> & { invalid?: boolean; inputSize?: 'sm' | 'md' };

export const Input = forwardRef<HTMLInputElement, InputProps>(function Input({ className, invalid, inputSize = 'md', ...rest }, ref) {
  return <input ref={ref} aria-invalid={invalid || undefined} className={cn(inputSize === 'sm' ? field.inputSm : field.input, className)} {...rest} />;
});

type SelectProps = SelectHTMLAttributes<HTMLSelectElement> & { invalid?: boolean };

export const Select = forwardRef<HTMLSelectElement, SelectProps>(function Select({ className, invalid, ...rest }, ref) {
  return <select ref={ref} aria-invalid={invalid || undefined} className={cn(field.select, className)} {...rest} />;
});

type TextareaProps = TextareaHTMLAttributes<HTMLTextAreaElement> & { invalid?: boolean };

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaProps>(function Textarea({ className, invalid, ...rest }, ref) {
  return <textarea ref={ref} aria-invalid={invalid || undefined} className={cn(field.textarea, className)} {...rest} />;
});

type CheckboxProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> & { label: ReactNode; description?: ReactNode };

/** A checkbox with its label (and optional description) beside it. */
export const Checkbox = forwardRef<HTMLInputElement, CheckboxProps>(function Checkbox({ label, description, className, ...rest }, ref) {
  return (
    <label className={cn('flex items-start gap-[12px] cursor-pointer select-none', rest.disabled && 'cursor-not-allowed opacity-60', className)}>
      <input ref={ref} type="checkbox" className={cn(field.checkbox, 'mt-0.5 shrink-0')} {...rest} />
      <span className="min-w-0">
        <span className="block text-sm font-medium text-slate-800">{label}</span>
        {description && <span className="block text-xs leading-5 text-slate-500 mt-0.5">{description}</span>}
      </span>
    </label>
  );
});

interface SwitchProps {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: ReactNode;
  description?: ReactNode;
  disabled?: boolean;
  testId?: string;
}

/** An on/off toggle (role="switch"). */
export function Switch({ checked, onChange, label, description, disabled, testId }: SwitchProps) {
  const id = useId();
  return (
    <div className={cn('flex items-start justify-between gap-[16px]', disabled && 'opacity-60')}>
      <div className="min-w-0">
        <label htmlFor={id} className="block text-sm font-medium text-slate-800 cursor-pointer">{label}</label>
        {description && <p className="text-xs leading-5 text-slate-500 mt-0.5">{description}</p>}
      </div>
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={checked}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        data-testid={testId}
        className={cn(
          'relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition-colors duration-200',
          'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-navy/50 focus-visible:ring-offset-2 disabled:cursor-not-allowed',
          checked ? 'bg-brand-navy' : 'bg-slate-300',
        )}
      >
        <span className={cn('inline-block h-5 w-5 rounded-full bg-white shadow transition-transform duration-200 ease-out-soft', checked ? 'translate-x-[1.375rem]' : 'translate-x-0.5')} />
      </button>
    </div>
  );
}
