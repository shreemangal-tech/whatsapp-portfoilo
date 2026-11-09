'use client';

import { MaterialInput } from '../ui/material-controls';
import type { KeyboardEvent } from 'react';
import { useEffect, useId, useMemo, useState } from 'react';

import type { Specialization } from '@clinic/contracts';

export function SpecializationCombobox({
  disabled = false,
  items,
  onChange,
  value,
}: {
  disabled?: boolean;
  items: Specialization[];
  onChange: (id: string) => void;
  value: string;
}) {
  const listId = useId();
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);

  const selected = items.find(({ id }) => id === value);
  const results = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return items.filter(
      (item) =>
        needle === '' ||
        item.name.toLowerCase().includes(needle) ||
        item.aliases.some((alias) => alias.toLowerCase().includes(needle)),
    );
  }, [items, query]);

  useEffect(() => {
    if (open) return;
    setQuery(selected?.name ?? '');
  }, [open, selected?.name, value]);

  useEffect(() => {
    setActiveIndex((current) =>
      results.length === 0 ? 0 : Math.min(current, results.length - 1),
    );
  }, [results.length]);

  function select(item: Specialization): void {
    onChange(item.id);
    setQuery(item.name);
    setOpen(false);
  }

  function keyDown(event: KeyboardEvent<HTMLInputElement>): void {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setOpen(true);
      setActiveIndex((index) =>
        !open || results.length === 0
          ? 0
          : Math.min(index + 1, results.length - 1),
      );
      return;
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      setOpen(true);
      setActiveIndex((index) => Math.max(index - 1, 0));
      return;
    }
    if (event.key === 'Enter' && open) {
      event.preventDefault();
      const item = results[activeIndex];
      if (item !== undefined) {
        select(item);
      }
      return;
    }
    if (event.key === 'Escape' && open) {
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
    }
  }

  const activeOption = open ? results[activeIndex] : undefined;

  return (
    <label className="field-label doctor-combobox-v2">
      <span>
        Specialization <small>(Optional)</small>
      </span>
      <MaterialInput
        aria-activedescendant={
          activeOption === undefined
            ? undefined
            : `${listId}-option-${activeOption.id}`
        }
        aria-autocomplete="list"
        aria-controls={listId}
        aria-expanded={open}
        aria-label="Specialization"
        autoComplete="off"
        disabled={disabled}
        placeholder="Search specializations"
        role="combobox"
        value={query}
        onBlur={() => {
          window.setTimeout(() => {
            setOpen(false);
          }, 100);
        }}
        onChange={(event) => {
          setQuery(event.target.value);
          onChange('');
          setActiveIndex(0);
          setOpen(true);
        }}
        onFocus={() => {
          setOpen(true);
        }}
        onKeyDown={keyDown}
      />
      {open && !disabled && (
        <ul aria-label="Matching specializations" id={listId} role="listbox">
          {results.map((item, index) => (
            <li
              aria-selected={item.id === value}
              className={index === activeIndex ? 'active' : ''}
              id={`${listId}-option-${item.id}`}
              key={item.id}
              role="option"
              onMouseDown={(event) => {
                event.preventDefault();
                select(item);
              }}
            >
              {item.name}
            </li>
          ))}
          {results.length === 0 && (
            <li
              aria-disabled="true"
              aria-selected="false"
              className="empty"
              role="option"
            >
              No matches
            </li>
          )}
        </ul>
      )}
    </label>
  );
}
