"use client";

import { Plus } from "lucide-react";
import { useState } from "react";
import { chip, control } from "@/components/form-styles";
import type { ExpensePerson } from "@/lib/finance/shared-expense-types";
import { nameList } from "./name-list";
import { Avatar } from "./people-ui";
import type { PeopleParticipant } from "./share-view";

const SHOWN = 8;
export type Company = { people: ExpensePerson[]; groups: ExpensePerson[][] };

export function PeoplePicker({ company, chosen, onChange, most = 19, children }: { children?: React.ReactNode; company: Company; chosen: PeopleParticipant[]; onChange: (chosen: PeopleParticipant[]) => void; most?: number }) {
  const [draft, setDraft] = useState("");
  const same = (person: ExpensePerson) => (item: PeopleParticipant) => item.personId === person.id || item.name.toLowerCase() === person.name.toLowerCase();
  const search = draft.trim().toLowerCase();
  const offered = company.people.filter(person => chosen.some(same(person)) || !search || person.name.toLowerCase().includes(search));
  const shown = search ? offered : offered.filter((person, index) => index < SHOWN || chosen.some(same(person)));
  const added = chosen.filter(item => !company.people.some(person => same(person)(item)));
  const add = () => {
    const name = draft.trim(), saved = company.people.find(person => person.name.toLowerCase() === search);
    if (name && chosen.length < most && !chosen.some(item => item.name.toLowerCase() === search)) onChange([...chosen, { name: saved?.name ?? name, personId: saved?.id ?? null }]);
    setDraft("");
  };
  const toggle = (person: ExpensePerson) => {
    if (chosen.some(same(person))) onChange(chosen.filter(item => !same(person)(item)));
    else if (chosen.length < most) onChange([...chosen, { name: person.name, personId: person.id }]);
    setDraft("");
  };
  return <div role="group" aria-label="With" className="flex flex-wrap items-center gap-1.5">
    {children}
    {!chosen.length && !search && company.groups.map(group => <button key={group.map(person => person.id).join()} type="button" onClick={() => onChange(group.map(person => ({ name: person.name, personId: person.id })))} className={`${chip(false)} !pl-1`}>
      <span className="flex -space-x-2">{group.slice(0, 4).map(person => <span key={person.id} className="rounded-full ring-2 ring-card"><Avatar name={person.name} size="sm" /></span>)}</span>{nameList(group.map(person => person.name))}</button>)}
    {shown.map(person => <button key={person.id} type="button" aria-pressed={chosen.some(same(person))} onClick={() => toggle(person)} className={`${chip(chosen.some(same(person)))} !pl-1`}><Avatar name={person.name} size="sm" />{person.name}</button>)}
    {added.map(item => <button key={item.name} type="button" aria-pressed="true" onClick={() => onChange(chosen.filter(other => other !== item))} className={`${chip(true)} !pl-1`}><Avatar name={item.name} size="sm" />{item.name}</button>)}
    <span className="relative inline-flex"><input value={draft} autoComplete="off" maxLength={100} aria-label="Add someone" placeholder={company.people.length ? "Someone else" : "Name"} onChange={event => setDraft(event.target.value)}
      onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); add(); } }} className={`${control} w-40 rounded-full pr-9 lg:h-8`} />
      {draft.trim() && <button type="button" aria-label="Add" onClick={add} className="absolute inset-y-0 right-0 grid w-9 place-items-center rounded-full text-muted-foreground hover:text-foreground"><Plus className="size-4" aria-hidden="true" /></button>}</span>
  </div>;
}
