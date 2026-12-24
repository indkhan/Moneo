"use client";

import { useActionState, useRef, type ReactNode } from "react";
import { primaryButton } from "@/components/form-styles";
import { SAVED_EVENT } from "@/components/safe-form";
import { Drawer } from "@/components/ui/drawer";
import { recurringCadences } from "@/lib/finance/cadences";
import type { ActionState } from "./actions";
import { ScheduleFields, type ScheduleDefaults } from "./schedule-fields";

type Action = (state: ActionState, form: FormData) => Promise<ActionState>;

function Hidden({ values }: { values: Record<string, string> }) {
  return <>{Object.entries(values).map(([name, value]) => <input key={name} type="hidden" name={name} value={value} />)}</>;
}

export function ActionForm({ action, hidden = {}, className, children, onDone }: { action: Action; hidden?: Record<string, string>; className?: string; children: ReactNode; onDone?: () => void }) {
  const form = useRef<HTMLFormElement>(null);
  const [state, submit, pending] = useActionState<ActionState, FormData>(async (previous, data) => {
    const next = await action(previous, data);
    if (next.done) { form.current?.dispatchEvent(new CustomEvent(SAVED_EVENT, { bubbles: true })); onDone?.(); }
    return next;
  }, {});
  return <form ref={form} action={submit} className={className}>
    <Hidden values={hidden} />
    <fieldset disabled={pending} className="contents">{children}</fieldset>
    {state.error && <p role="alert" className="col-span-full basis-full text-[13px] text-danger">{state.error}</p>}
  </form>;
}

export function ConfirmSchedule({ title, trigger, triggerLabel, triggerClassName, action, hidden, defaults, categories, submitLabel, onDone }: {
  title: string; trigger: ReactNode; triggerLabel?: string; triggerClassName: string; action: Action; hidden: Record<string, string>; defaults: ScheduleDefaults; categories: string[]; submitLabel: string; onDone?: () => void;
}) {
  return <Drawer title={title} trigger={trigger} triggerLabel={triggerLabel} triggerClassName={triggerClassName}>
    <ActionForm action={action} hidden={hidden} onDone={onDone} className="grid grid-cols-2 gap-x-3 gap-y-4">
      <ScheduleFields defaults={defaults} categories={categories} cadences={recurringCadences} cadenceName="scheduleCadence" /><button className={`${primaryButton} col-span-2 mt-2`}>{submitLabel}</button></ActionForm>
  </Drawer>;
}
