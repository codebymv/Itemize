import { useState } from 'react';
import { ListPlus } from 'lucide-react';
import { contrastTextFor } from '@/lib/cardAccent';

import type { Form, FormField, JsonRecord } from '@/types';
import { publicFormFieldState } from '@/pages/forms/publicFormBehavior';
import { FormFieldInput } from '@/components/forms/FormFieldInput';
import { PreviewPlaceholder } from '@/components/preview/PreviewPlaceholder';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

const fieldKey = (field: FormField) => String(field.id ?? field.field_order);

type PreviewForm = Pick<Form, 'name' | 'description' | 'submit_button_text' | 'theme' | 'fields'>;

interface FormPreviewCanvasProps {
  form: PreviewForm;
  className?: string;
  idPrefix?: string;
}

export function FormPreviewCanvas({ form, className, idPrefix = 'form-preview' }: FormPreviewCanvasProps) {
  const [values, setValues] = useState<JsonRecord>({});
  const fields = [...(form.fields || [])].sort((a, b) => a.field_order - b.field_order);
  const buttonColor = form.theme?.primaryColor || '#2563EB';

  return (
    <div className={cn('bg-muted/20 p-4 sm:p-8', className)}>
      <form className="mx-auto w-full max-w-2xl overflow-hidden rounded-lg border bg-card shadow-sm" onSubmit={event => event.preventDefault()}>
        <div className="h-2" style={{ backgroundColor: buttonColor }} />
        <div className="space-y-6 p-6 sm:p-8">
          <header>
            <h2 className="text-2xl font-semibold">{form.name}</h2>
            {form.description && <p className="mt-2 text-sm text-muted-foreground">{form.description}</p>}
          </header>
          {fields.map(field => {
            const state = publicFormFieldState(field, values);
            if (!state.active) return null;
            const key = fieldKey(field);
            return (
              <FormFieldInput
                key={key}
                field={field}
                value={values[key]}
                required={state.required}
                controlId={`${idPrefix}-field-${key}`}
                onChange={value => setValues(current => ({ ...current, [key]: value }))}
              />
            );
          })}
          {fields.length === 0 && (
            <PreviewPlaceholder
              icon={ListPlus}
              size="compact"
              title="No fields yet"
              description="Add a field to build this form."
            />
          )}
          <Button
            type="button"
            aria-disabled="true"
            className="w-full cursor-default"
            style={{ backgroundColor: buttonColor, color: contrastTextFor(buttonColor) }}
          >
            {form.submit_button_text || 'Submit'}
          </Button>
        </div>
      </form>
    </div>
  );
}
