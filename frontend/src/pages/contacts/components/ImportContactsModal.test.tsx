import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ImportContactsModal } from './ImportContactsModal';

const importContactsCSV = vi.hoisted(() => vi.fn());
const saveCsv = vi.hoisted(() => vi.fn());
vi.mock('@/services/contactsApi', () => ({ importContactsCSV }));
vi.mock('@/lib/csv', () => ({ saveCsv }));

const onImported = vi.fn();
const onClose = vi.fn();

const choose = (text: string | Uint8Array, name = 'clients.csv') => {
    const file = new File([text], name);
    // The test browser has no arrayBuffer of its own.
    const bytes = typeof text === 'string' ? new TextEncoder().encode(text) : text;
    file.arrayBuffer = async () => bytes.slice().buffer as ArrayBuffer;
    fireEvent.change(screen.getByLabelText('Contact list file'), { target: { files: [file] } });
};
const figure = (label: string) => screen.getByText(label, { selector: 'dt' }).parentElement?.querySelector('dd')?.textContent;
const list = (name: string) => within(screen.getByRole('list', { name })).getAllByRole('listitem').map(item => item.textContent);

const messy = 'Name,Email,Phone,Shoe size\n'
    + 'Ada Lovelace,ada@example.test,555 0100,38\n'
    + 'Bo Diaz,bo@@example,555 0101,\n'
    + 'Ada again,ADA@example.test,,\n'
    + ',,555 0102,\n'
    + 'Cy Young,cy@example.test,,\n';

beforeEach(() => {
    vi.clearAllMocks();
    render(<ImportContactsModal organizationId={7} onClose={onClose} onImported={onImported} />);
});

describe('ImportContactsModal', () => {
    it('shows what will happen, then what happened, by the row in the file', async () => {
        choose(messy);
        expect(await screen.findByRole('button', { name: 'Add 3 contacts' })).toBeEnabled();
        expect([figure('Ready to add'), figure('Repeated'), figure('Left out')]).toEqual(['3', '1', '1']);
        expect(list('Not added')).toEqual(['Row 4Ada again: Same as row 2', 'Row 5No name, email or company']);
        expect(list('Added with a change')).toEqual(['Row 3Bo Diaz: Email left off: “bo@@example”']);
        expect(importContactsCSV).not.toHaveBeenCalled();

        importContactsCSV.mockResolvedValue({
            imported: 2, skipped: 1, skippedRows: [3], replayed: false, errors: [], errorCount: 0, errorsTruncated: false,
        });
        fireEvent.click(screen.getByRole('button', { name: 'Add 3 contacts' }));
        await waitFor(() => expect(figure('Added')).toBe('2'));
        expect(importContactsCSV).toHaveBeenCalledWith([
            { first_name: 'Ada', last_name: 'Lovelace', email: 'ada@example.test', phone: '555 0100' },
            { first_name: 'Bo', last_name: 'Diaz', phone: '555 0101' },
            { first_name: 'Cy', last_name: 'Young', email: 'cy@example.test' },
        ], 7, { idempotencyKey: expect.any(String), skipDuplicates: true });
        expect([figure('Already there'), figure('Left out')]).toEqual(['2', '1']);
        expect(list('Not added')[2]).toBe('Row 6Cy Young: Already in your contacts');
        expect(onImported).toHaveBeenCalledOnce();

        fireEvent.click(screen.getByRole('button', { name: 'Save rows not added' }));
        expect(saveCsv).toHaveBeenCalledWith('contacts-not-added', [
            ['Name', 'Email', 'Phone', 'Shoe size', 'Why'],
            ['Ada again', 'ADA@example.test', '', '', 'Same as row 2'],
            ['', '', '555 0102', '', 'No name, email or company'],
            ['Cy Young', 'cy@example.test', '', '', 'Already in your contacts'],
        ]);
    });

    it('asks which column is which when it cannot tell', async () => {
        choose('Quién,Dónde\nAda Lovelace,Tucson\nBo Diaz,Phoenix\n');
        const name = await screen.findByLabelText('Quién');
        expect(screen.getByRole('button', { name: 'Add 0 contacts' })).toBeDisabled();
        fireEvent.change(name, { target: { value: 'full_name' } });
        fireEvent.change(screen.getByLabelText('Dónde'), { target: { value: 'city' } });
        expect(screen.getByRole('button', { name: 'Add 2 contacts' })).toBeEnabled();
        fireEvent.click(screen.getByRole('checkbox', { name: 'The first row is column names' }));
        fireEvent.change(screen.getByLabelText('Column 1'), { target: { value: 'full_name' } });
        expect(screen.getByRole('button', { name: 'Add 3 contacts' })).toBeEnabled();
    });

    it('stays on the file step and says why a file cannot be used', async () => {
        choose(new Uint8Array([0x50, 0x4b, 3, 4]), 'clients.xlsx');
        expect(await screen.findByRole('alert')).toHaveTextContent('Save this spreadsheet as a CSV file');
        choose('Name\nAda\n');
        expect(await screen.findByRole('button', { name: 'Add 1 contact' })).toBeEnabled();
        expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    it('keeps the list after a failure and repeats the same attempt', async () => {
        choose(messy);
        const button = await screen.findByRole('button', { name: 'Add 3 contacts' });
        importContactsCSV.mockRejectedValueOnce(new Error('Network Error'));
        fireEvent.click(button);
        expect(await screen.findByRole('alert')).toHaveTextContent('nobody is added twice');
        importContactsCSV.mockRejectedValueOnce({ response: { status: 403, data: { error: 'Your plan holds 2 contacts.' } } });
        fireEvent.click(screen.getByRole('button', { name: 'Add 3 contacts' }));
        await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Your plan holds 2 contacts.'));
        const [first, second] = importContactsCSV.mock.calls.map(call => call[2].idempotencyKey);
        expect(second).toBe(first);

        // A different list is a different attempt.
        importContactsCSV.mockRejectedValueOnce(new Error('Network Error'));
        fireEvent.click(screen.getByRole('checkbox', { name: 'Skip people who are already in your contacts' }));
        fireEvent.click(screen.getByRole('button', { name: 'Add 4 contacts' }));
        await waitFor(() => expect(importContactsCSV).toHaveBeenCalledTimes(3));
        expect(importContactsCSV.mock.calls[2][2]).toMatchObject({ skipDuplicates: false });
        expect(importContactsCSV.mock.calls[2][2].idempotencyKey).not.toBe(first);
        expect(onImported).not.toHaveBeenCalled();
    });
});
