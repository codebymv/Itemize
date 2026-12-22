import React, { FormEvent, useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { contrastTextFor } from '@/lib/cardAccent';
import { FormFieldInput } from '@/components/forms/FormFieldInput';
import { LoadingState } from '@/components/feedback/LoadingState';
import { getPublicForm, PublicFormData, submitPublicForm } from '@/services/formsApi';
import type { FormField, JsonRecord } from '@/types';
import { publicFormFieldState, safePublicFormRedirect } from './publicFormBehavior';
import { useSingleFlightAction } from '@/hooks/useSingleFlightAction';
import { useStableMutationKey } from '@/hooks/useStableMutationKey';
import { Button } from '@/components/ui/button';

const fieldKey = (field: FormField) => String(field.id);

export default function PublicFormPage() {
    const { identifier } = useParams<{ identifier: string }>();
    const [form, setForm] = useState<PublicFormData | null>(null);
    const [values, setValues] = useState<JsonRecord>({});
    const [loading, setLoading] = useState(true);
    const { pending: submitting, run } = useSingleFlightAction();
    const submissionKey = useStableMutationKey('public-form-submission');
    const [error, setError] = useState('');
    const [successMessage, setSuccessMessage] = useState('');

    useEffect(() => {
        let active = true;
        if (!identifier) {
            setError('Form not found');
            setLoading(false);
            return;
        }
        getPublicForm(identifier)
            .then(result => {
                if (active) setForm(result);
            })
            .catch(() => {
                if (active) setError('This form is unavailable.');
            })
            .finally(() => {
                if (active) setLoading(false);
            });
        return () => {
            active = false;
        };
    }, [identifier]);

    const submit = async (event: FormEvent) => {
        event.preventDefault();
        if (!identifier) return;
        setError('');
        await run(async () => {
            try {
                const signature = JSON.stringify(values);
                const result = await submitPublicForm(
                    identifier,
                    values,
                    submissionKey.keyFor(`${identifier}:${signature}`),
                );
                submissionKey.reset();
                setSuccessMessage(result.message || 'Thank you for your submission.');
                const redirect = safePublicFormRedirect(result.redirect_url);
                if (redirect) window.location.assign(redirect);
            } catch {
                setError('Please review your answers and try again.');
            }
        });
    };

    if (loading) {
        return (
            <main className="min-h-screen grid place-items-center bg-muted/20">
                <LoadingState kind="page" message="Loading form" className="min-h-screen" />
            </main>
        );
    }

    if (!form) {
        return (
            <main className="min-h-screen grid place-items-center bg-muted/20 px-4">
                <div className="w-full max-w-lg rounded-lg border bg-card p-6 text-center shadow-sm">
                    <h1 className="text-lg font-semibold">Form unavailable</h1>
                    <p className="mt-2 text-sm text-muted-foreground">{error || 'This form is unavailable.'}</p>
                </div>
            </main>
        );
    }

    if (successMessage) {
        return (
            <main className="min-h-screen grid place-items-center bg-muted/20 px-4">
                <div className="w-full max-w-lg rounded-lg border bg-card p-6 text-center shadow-sm">
                    <h1 className="text-lg font-semibold">Submitted</h1>
                    <p className="mt-2 text-muted-foreground">{successMessage}</p>
                </div>
            </main>
        );
    }

    const buttonColor = form.theme?.primaryColor || '#2563EB';

    return (
        <main className="min-h-screen bg-muted/20 px-4 py-10">
            <form
                onSubmit={submit}
                className="mx-auto w-full max-w-2xl overflow-hidden rounded-lg border bg-card shadow-sm"
            >
                <div
                    className="h-2"
                    style={{ backgroundColor: buttonColor }}
                />
                <div className="space-y-6 p-6 sm:p-8">
                    <header>
                        <h1 className="text-2xl font-semibold">{form.name}</h1>
                        {form.description && (
                            <p className="mt-2 text-sm text-muted-foreground">{form.description}</p>
                        )}
                        <p className="mt-2 text-xs text-muted-foreground">{form.organization_name}</p>
                    </header>

                    {form.fields.map(field => {
                        const state = publicFormFieldState(field, values);
                        if (!state.active) return null;
                        return (
                            <FormFieldInput
                                key={fieldKey(field)}
                                field={field}
                                value={values[fieldKey(field)]}
                                required={state.required}
                                controlId={`form-field-${fieldKey(field)}`}
                                onChange={(value) => setValues(current => ({
                                    ...current,
                                    [fieldKey(field)]: value,
                                }))}
                            />
                        );
                    })}

                    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
                    <Button
                        type="submit"
                        disabled={submitting}
                        aria-busy={submitting ? 'true' : undefined}
                        className="w-full hover:opacity-90"
                        style={{ backgroundColor: buttonColor, color: contrastTextFor(buttonColor) }}
                    >
                        {submitting && <Loader2 aria-hidden="true" className="animate-spin" />}
                        {form.submit_button_text || 'Submit'}
                    </Button>
                </div>
            </form>
        </main>
    );
}
