import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import type { FormField } from '@/types';
import { FormFieldInput } from './FormFieldInput';

const choices = ['Repair', 'Install'].map(value => ({ label: value, value }));
const field = (field_type: string, more: Partial<FormField> = {}) => ({
  id: 1, field_type, label: 'Service needed', is_required: true, field_order: 0, width: 'full', ...more,
}) as FormField;

function show(input: FormField, onChange = vi.fn()) {
  render(<FormFieldInput field={input} value={undefined} required controlId="q1" onChange={onChange} />);
  return onChange;
}

describe('FormFieldInput', () => {
  it.each(['text', 'email', 'phone', 'textarea', 'rating'])('names a %s answer by its question', type => {
    show(field(type, { help_text: 'Tell us briefly.' }));
    const control = screen.getByLabelText(/Service needed/);
    expect(control).toBeRequired();
    expect(control).toHaveAccessibleDescription('Tell us briefly.');
  });

  it('names a select by its question and reports the choice', () => {
    const onChange = show(field('select', { options: choices }));
    fireEvent.change(screen.getByRole('combobox', { name: /Service needed/ }), { target: { value: 'Install' } });
    expect(onChange).toHaveBeenCalledWith('Install');
  });

  it('names a group of choices by its question', () => {
    const onChange = show(field('radio', { options: choices }));
    expect(screen.getByRole('radiogroup', { name: /Service needed/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('radio', { name: 'Repair' }));
    expect(onChange).toHaveBeenCalledWith('Repair');
  });

  it('keeps the wording of a single checkbox', () => {
    show(field('checkbox', { placeholder: 'I agree' }));
    expect(screen.getByRole('checkbox')).toHaveAccessibleName(/I agree/);
  });
});
