'use client';

import Link from 'next/link';
import type { MouseEvent, ReactNode } from 'react';
import { cn } from './cn';
import { buttonClass, type ButtonSize, type ButtonVariant } from './styles';
import { Spinner } from './Spinner';

interface ButtonBaseProps {
  variant?: ButtonVariant;
  size?: ButtonSize;
  children?: ReactNode;
  disabled?: boolean;
  /** Shows a spinner, keeps the width, and blocks clicks. */
  loading?: boolean;
  /** Icon before the label. */
  icon?: ReactNode;
  /** Icon after the label. */
  iconRight?: ReactNode;
  fullWidth?: boolean;
  testId?: string;
  className?: string;
  /** Required for icon-only buttons. */
  ariaLabel?: string;
  title?: string;
}

interface ButtonAsButtonProps extends ButtonBaseProps {
  href?: never;
  onClick?: (e: MouseEvent<HTMLButtonElement>) => void;
  type?: 'button' | 'submit' | 'reset';
  form?: string;
}

interface ButtonAsLinkProps extends ButtonBaseProps {
  href: string;
  onClick?: never;
  type?: never;
  form?: never;
}

type ButtonProps = ButtonAsButtonProps | ButtonAsLinkProps;

export function Button({
  variant = 'primary',
  size = 'md',
  children,
  disabled = false,
  loading = false,
  icon,
  iconRight,
  fullWidth,
  testId,
  className,
  ariaLabel,
  title,
  href,
  onClick,
  type = 'button',
  form,
}: ButtonProps) {
  const iconOnly = size === 'icon' || size === 'icon-sm';
  const classes = buttonClass(variant, size, cn(fullWidth && 'w-full', className));

  const content = (
    <>
      {loading ? <Spinner className="h-4 w-4" /> : icon && <span className="shrink-0 [&>svg]:h-4 [&>svg]:w-4" aria-hidden="true">{icon}</span>}
      {!iconOnly && children}
      {!iconOnly && iconRight && !loading && <span className="shrink-0 [&>svg]:h-4 [&>svg]:w-4" aria-hidden="true">{iconRight}</span>}
    </>
  );

  if (href) {
    const blocked = disabled || loading;
    return (
      <Link
        href={href}
        className={classes}
        data-testid={testId}
        aria-label={ariaLabel}
        title={title}
        aria-disabled={blocked || undefined}
        tabIndex={blocked ? -1 : undefined}
      >
        {content}
      </Link>
    );
  }

  return (
    <button
      type={type}
      form={form}
      onClick={onClick}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      aria-label={ariaLabel}
      title={title}
      className={classes}
      data-testid={testId}
    >
      {content}
    </button>
  );
}
