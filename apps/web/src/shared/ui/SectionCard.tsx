import React from 'react';

interface SectionCardProps {
  title: string;
  subtitle?: string;
  rightSlot?: React.ReactNode;
  children: React.ReactNode;
}

export const SectionCard: React.FC<SectionCardProps> = ({
  title,
  subtitle,
  rightSlot,
  children,
}) => {
  return (
    <section className="rounded-2xl bg-slate-50 border border-slate-200 p-3 space-y-2.5">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h3 className="text-xs font-bold text-slate-900">{title}</h3>
          {subtitle && <p className="text-[11px] text-slate-500 mt-0.5">{subtitle}</p>}
        </div>
        {rightSlot}
      </div>
      {children}
    </section>
  );
};
