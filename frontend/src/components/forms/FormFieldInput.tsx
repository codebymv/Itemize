import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { NativeSelect } from '@/components/ui/native-select';
import { Textarea } from '@/components/ui/textarea';
import type { FormField, JsonValue } from '@/types';

interface FormFieldInputProps {
  field: FormField;
  value: JsonValue | undefined;
  required: boolean;
  /** Unique on the page: names the control, its label and its help text. */
  controlId: string;
  onChange: (value: JsonValue) => void;
}

/**
 * One question of a customer form: its label, its control and its help text.
 * The public page and the editor's preview both render this, so the preview
 * always matches what customers see.
 */
export function FormFieldInput({ field, required, controlId, ...props }: FormFieldInputProps) {
  // With several choices the question names the group, not one input.
  const isGroup = field.field_type === 'radio'
    || (field.field_type === 'checkbox' && Boolean(field.options?.length));
  return (
    <div className="space-y-2">
      <Label id={`${controlId}-label`} htmlFor={isGroup ? undefined : controlId} className="block">
        {field.label}
        {required && <span aria-hidden="true" className="ml-1 text-destructive">*</span>}
      </Label>
      <FieldControl field={field} required={required} controlId={controlId} {...props} />
      {field.help_text && (
        <p id={`${controlId}-help`} className="text-xs text-muted-foreground">{field.help_text}</p>
      )}
    </div>
  );
}

function FieldControl({ field, value, required, controlId, onChange }: FormFieldInputProps) {
  const describedBy = field.help_text ? `${controlId}-help` : undefined;
  const shared = { id: controlId, required, 'aria-describedby': describedBy };
  const group = { 'aria-labelledby': `${controlId}-label`, 'aria-describedby': describedBy };
  const text = typeof value === 'string' ? value : '';
  const options = (field.options || []).map(option => (
    typeof option === 'string' ? { label: option, value: option } : option
  ));

  if (field.field_type === 'textarea') {
    return (
      <Textarea
        {...shared}
        className="min-h-28"
        placeholder={field.placeholder}
        value={text}
        onChange={event => onChange(event.target.value)}
      />
    );
  }

  if (field.field_type === 'select') {
    return (
      <NativeSelect {...shared} value={text} onChange={event => onChange(event.target.value)}>
        <option value="">Select an option</option>
        {options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
      </NativeSelect>
    );
  }

  if (field.field_type === 'radio') {
    return (
      <div role="radiogroup" {...group} className="space-y-2">
        {options.map(option => (
          <label key={option.value} className="flex items-center gap-2 text-sm">
            <input
              type="radio"
              name={controlId}
              required={required}
              checked={value === option.value}
              onChange={() => onChange(option.value)}
            />
            {option.label}
          </label>
        ))}
      </div>
    );
  }

  if (field.field_type === 'checkbox' && options.length === 0) {
    return (
      <div className="flex items-center gap-2 text-sm">
        <input
          {...shared}
          type="checkbox"
          checked={value === true}
          onChange={event => onChange(event.target.checked)}
        />
        <label htmlFor={controlId}>{field.placeholder || 'Yes'}</label>
      </div>
    );
  }

  if (field.field_type === 'checkbox') {
    const selected = Array.isArray(value) ? value.map(String) : [];
    return (
      <div role="group" {...group} className="space-y-2">
        {options.map(option => (
          <label key={option.value} className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={selected.includes(option.value)}
              onChange={event => onChange(event.target.checked
                ? [...selected, option.value]
                : selected.filter(item => item !== option.value))}
            />
            {option.label}
          </label>
        ))}
      </div>
    );
  }

  if (field.field_type === 'rating' || field.field_type === 'nps') {
    const isRating = field.field_type === 'rating';
    return (
      <Input
        {...shared}
        type="number"
        min={isRating ? 1 : 0}
        max={isRating ? 5 : 10}
        step={1}
        value={typeof value === 'number' ? value : ''}
        onChange={event => onChange(event.target.value === '' ? '' : Number(event.target.value))}
      />
    );
  }

  const inputType = { email: 'email', phone: 'tel', date: 'date', number: 'number' }[field.field_type] || 'text';
  return (
    <Input
      {...shared}
      type={inputType}
      placeholder={field.placeholder}
      value={typeof value === 'string' || typeof value === 'number' ? value : ''}
      onChange={event => onChange(field.field_type === 'number' && event.target.value !== ''
        ? Number(event.target.value)
        : event.target.value)}
    />
  );
}
