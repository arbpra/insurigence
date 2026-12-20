import type { HTMLAttributes, ReactNode } from 'react';
import { cn } from './cn';
import { surface, text } from './styles';

interface CardProps extends HTMLAttributes<HTMLDivElement> {
  /** Adds the standard padding (default true). */
  padded?: boolean;
  /** Lifts on hover; use when the whole card is clickable. */
  interactive?: boolean;
  testId?: string;
}

export function Card({ padded = true, interactive, testId, className, children, ...rest }: CardProps) {
  return (
    <div
      className={cn(interactive ? surface.cardInteractive : surface.card, padded && 'p-[20px] sm:p-6', className)}
      data-testid={testId}
      {...rest}
    >
      {children}
    </div>
  );
}

interface CardHeaderProps {
  title: ReactNode;
  description?: ReactNode;
  /** Buttons or links at the right. */
  actions?: ReactNode;
  className?: string;
}

/** A card's title row. Put it first inside a <Card>. */
export function CardHeader({ title, description, actions, className }: CardHeaderProps) {
  return (
    <div className={cn('mb-[20px] flex flex-wrap items-start justify-between gap-x-4 gap-y-2', className)}>
      <div className="min-w-0">
        <h2 className={text.h2}>{title}</h2>
        {description && <p className={cn(text.small, 'mt-1 max-w-prose')}>{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}
