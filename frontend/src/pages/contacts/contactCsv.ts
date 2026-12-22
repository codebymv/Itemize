import type { ImportContactData } from '@/services/contactsApi';

export const MAX_CONTACT_CSV_BYTES = 5 * 1024 * 1024;
export const MAX_CONTACT_CSV_ROWS = 10_000;
export const MAX_CONTACT_CSV_COLUMNS = 200;

type ContactField = Exclude<keyof ImportContactData, 'firstName' | 'lastName' | 'jobTitle'>;
export type ColumnUse = ContactField | 'full_name' | 'street_2';

/** What a column can hold, in the order the menus list it. */
export const COLUMN_USES: ReadonlyArray<{ value: ColumnUse; label: string }> = [
    { value: 'full_name', label: 'Full name' },
    { value: 'first_name', label: 'First name' },
    { value: 'last_name', label: 'Last name' },
    { value: 'email', label: 'Email' },
    { value: 'phone', label: 'Phone' },
    { value: 'company', label: 'Company' },
    { value: 'job_title', label: 'Job title' },
    { value: 'street', label: 'Street' },
    { value: 'street_2', label: 'Street, second line' },
    { value: 'city', label: 'City' },
    { value: 'state', label: 'State' },
    { value: 'zip', label: 'ZIP or postcode' },
    { value: 'country', label: 'Country' },
    { value: 'status', label: 'Status' },
    { value: 'tags', label: 'Tags' },
];

/** The longest value the server keeps in each field. */
const MAX_LENGTH: Record<Exclude<ContactField, 'email' | 'phone' | 'status' | 'tags'>, number> = {
    first_name: 100,
    last_name: 100,
    company: 200,
    job_title: 100,
    street: 200,
    city: 100,
    state: 100,
    zip: 30,
    country: 100,
};
const STATUSES = new Set(['active', 'inactive', 'archived']);

/* ---------- Reading the file ---------- */

const startsWith = (bytes: Uint8Array, ...signature: number[]): boolean =>
    signature.every((byte, index) => bytes[index] === byte);

/** Turns the file into text, whichever program saved it. */
export const decodeSheet = (buffer: ArrayBuffer): string => {
    if (buffer.byteLength > MAX_CONTACT_CSV_BYTES) {
        throw new Error('CSV files are limited to 5 MB. Split the list and import each part.');
    }
    const bytes = new Uint8Array(buffer);
    // An Excel workbook, new or old, chosen in place of a CSV.
    if (startsWith(bytes, 0x50, 0x4b) || startsWith(bytes, 0xd0, 0xcf, 0x11, 0xe0)) {
        throw new Error('Save this spreadsheet as a CSV file, then choose the CSV here.');
    }
    const encoding = startsWith(bytes, 0xff, 0xfe) || (bytes[1] === 0 && bytes[3] === 0)
        ? 'utf-16le'
        : startsWith(bytes, 0xfe, 0xff) || (bytes[0] === 0 && bytes[2] === 0)
            ? 'utf-16be'
            : 'utf-8';
    let text: string;
    try {
        text = new TextDecoder(encoding, { fatal: true }).decode(bytes);
    } catch {
        // Older Windows programs save accents this way.
        text = new TextDecoder('windows-1252').decode(bytes);
    }
    if (text.includes('\0') || text.startsWith('%PDF')) {
        throw new Error('That is not a CSV file.');
    }
    return text;
};

const splitRecords = (text: string, delimiter: string, sample = false): string[][] => {
    const records: string[][] = [];
    let record: string[] = [];
    let value = '';
    let quotedFrom = 0;

    const endValue = () => {
        record.push(value);
        value = '';
    };
    const endRecord = () => {
        endValue();
        records.push(record);
        record = [];
    };

    for (let index = 0; index < text.length; index += 1) {
        const character = text[index];
        if (quotedFrom) {
            if (character !== '"') {
                value += character;
            } else if (text[index + 1] === '"') {
                value += '"';
                index += 1;
            } else {
                quotedFrom = 0;
            }
        } else if (character === '"' && value.trim().length === 0) {
            value = '';
            quotedFrom = records.length + 1;
        } else if (character === delimiter) {
            endValue();
        } else if (character === '\n') {
            endRecord();
        } else {
            value += character;
        }
    }
    if (quotedFrom && !sample) {
        throw new Error(`Row ${quotedFrom} has a quote mark that is never closed. Fix that row and try again.`);
    }
    if (value.length > 0 || record.length > 0) endRecord();
    return records;
};

const isBlank = (values: string[]): boolean => values.every(value => value.trim().length === 0);

/* ---------- Knowing what each column holds ---------- */

const HEADINGS: Record<string, ColumnUse> = Object.fromEntries((Object.entries({
    first_name: 'first_name firstname first given_name forename fname',
    last_name: 'last_name lastname last surname family_name lname',
    full_name: 'name full_name fullname display_name contact contact_name contact_person client client_name client_full_name customer customer_name customer_full_name',
    company: 'company company_name organization organisation organization_name organisation_name organization_1_name business business_name account_name employer',
    job_title: 'job_title jobtitle title position role organization_title organization_1_title',
    status: 'status',
    tags: 'tags labels groups group_membership',
}) as Array<[ColumnUse, string]>).flatMap(([use, names]) => names.split(' ').map(name => [name, use])));

const PERSON_PREFIX = /^(contact|client|customer|primary)_(?=(first|last)_?name$)/;
const EMAIL_HEADING = /^((primary|main|work|business|home|personal|contact|client|customer|company|billing|other)_)?e_?mail(_\d)?(_address|_value)?$/;
const PHONE_HEADING = /^((primary|main|work|business|home|personal|contact|client|customer|company|office|mobile|cell|billing|other)_)?(phone|telephone|tel|mobile|cell|cellphone)(_\d)?(_number|_no|_value)?$/;
const ADDRESS_HEADING = /^(?:(business|work|home|other|billing|bill|mailing|shipping|ship|primary|address|address_\d)_)?(street|street_address|address|address_1|address_line_1|street_1|address_2|address_line_2|street_2|city|town|suburb|state|province|region|state_province|province_state|zip|zipcode|zip_code|postcode|post_code|postal_code|zip_postal_code|country|country_region)$/;

const addressUse = (part: string): ColumnUse => {
    if (/_2$/.test(part)) return 'street_2';
    if (/^(city|town|suburb)$/.test(part)) return 'city';
    if (/^(state|province|region)/.test(part)) return 'state';
    if (/^(zip|post)/.test(part)) return 'zip';
    return part.startsWith('country') ? 'country' : 'street';
};

const heading = (value: string): string => value
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '');

/** `address` names which of several addresses the column belongs to. */
const knownHeading = (value: string): { use: ColumnUse; address?: string } | null => {
    const name = heading(value).replace(PERSON_PREFIX, '');
    if (HEADINGS[name]) return { use: HEADINGS[name] };
    if (EMAIL_HEADING.test(name)) return { use: 'email' };
    if (PHONE_HEADING.test(name)) return { use: 'phone' };
    const address = ADDRESS_HEADING.exec(name);
    return address ? { use: addressUse(address[2]), address: address[1] ?? '' } : null;
};

const EMAIL = /[^\s@<>()[\]",;:]+@[^\s@<>()[\]",;:]+\.[^\s@<>()[\]",;:]*[^\s@<>()[\]",;:.]/g;
const isEmail = (value: string): boolean => value.match(EMAIL)?.[0] === value.trim();
const looksLikePhone = (value: string): boolean =>
    /^[+()\-.\s\d]+$/.test(value) && value.replace(/\D/g, '').length >= 7;

const mostly = (values: string[], test: (value: string) => boolean): boolean => {
    const filled = values.filter(value => value.trim()).slice(0, 50);
    return filled.length > 0 && filled.filter(test).length >= filled.length * 0.6;
};

export type SheetRow = { row: number; values: string[] };
export type ContactSheet = {
    columns: string[];
    rows: SheetRow[];
    /** What each column looks like it holds. Null leaves it out. */
    uses: Array<ColumnUse | null>;
    hasHeadings: boolean;
};

const guessUses = (columns: string[], rows: SheetRow[], hasHeadings: boolean): ContactSheet['uses'] => {
    const known = hasHeadings ? columns.map(knownHeading) : columns.map(() => null);
    const valuesOf = (index: number) => rows.map(({ values }) => values[index] ?? '');
    const filled = known.map((_, index) => valuesOf(index).filter(value => value.trim()).length);

    // A list can carry a work, a home and a billing address. Mixing them would make one that is wrong.
    const addresses = new Map<string, number>();
    known.forEach((column, index) => {
        if (column?.address === undefined) return;
        addresses.set(column.address, (addresses.get(column.address) ?? 0) + filled[index]);
    });
    const [address] = [...addresses].sort((one, two) => two[1] - one[1])[0] ?? [];

    const uses = known.map((column, index) => {
        if (!column || (column.address !== undefined && column.address !== address)) return null;
        // "Mr" sits under Title in lists that name the job in a column of its own.
        if (heading(columns[index]) === 'title' && known.filter(other => other?.use === 'job_title').length > 1) return null;
        // "Lead" or "Paid" is somebody else's status, not one of ours.
        if (column.use === 'status' && !mostly(valuesOf(index), value => STATUSES.has(value.trim().toLowerCase()))) return null;
        return column.use;
    });
    // A customer name beside a first and a last name is the company.
    const customer = columns.findIndex((column, index) => uses[index] === 'full_name' && /^(client|customer)/.test(heading(column)));
    if (customer >= 0 && !uses.includes('company') && (uses.includes('first_name') || uses.includes('last_name'))) {
        uses[customer] = 'company';
    }
    const findBy = (use: ColumnUse, test: (value: string) => boolean) => {
        if (uses.includes(use)) return;
        const index = uses.findIndex((current, column) => current === null && mostly(valuesOf(column), test));
        if (index >= 0) uses[index] = use;
    };
    findBy('email', isEmail);
    if (!hasHeadings) findBy('phone', looksLikePhone);
    return uses;
};

const delimiterOf = (text: string): string => {
    const sample = text.slice(0, 20_000);
    const score = (delimiter: string): number => {
        const rows = splitRecords(sample, delimiter, true).filter(values => !isBlank(values)).slice(0, 20);
        const known = Math.max(0, ...rows.map(values => values.filter(value => knownHeading(value)).length));
        const width = rows[0]?.length ?? 0;
        return known * 100 + (width > 1 ? rows.filter(values => values.length === width).length : 0);
    };
    return [',', ';', '\t', '|']
        .map(delimiter => ({ delimiter, score: score(delimiter) }))
        .reduce((best, next) => (next.score > best.score ? next : best)).delimiter;
};

/**
 * Reads the columns and rows of a list. `row` is the number the spreadsheet
 * shows beside it. The headings are found when they are not on the first row.
 */
export const readSheet = (source: string, headings?: boolean): ContactSheet => {
    const lines = source.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
    const declared = /^sep=(.)\n/i.exec(lines);
    const text = declared ? lines.slice(declared[0].length) : lines;
    const all = splitRecords(text, declared?.[1] ?? delimiterOf(text))
        .map((values, index) => ({ row: index + 1, values }))
        .filter(({ values }) => !isBlank(values));
    if (all.length === 0) throw new Error('That file is empty.');

    const knownIn = ({ values }: SheetRow) => values.filter(value => knownHeading(value)).length;
    let headingAt = all.slice(0, 10).findIndex(row => knownIn(row) > 1);
    if (headingAt < 0) {
        const looksLikeData = all[0].values.some(value => isEmail(value) || looksLikePhone(value));
        headingAt = knownIn(all[0]) > 0 || !looksLikeData ? 0 : -1;
    }
    if (headings === false) headingAt = -1;
    if (headings === true) headingAt = Math.max(headingAt, 0);

    const hasHeadings = headingAt >= 0;
    const rows = all.slice(headingAt + 1);
    if (rows.length === 0) throw new Error('That file has column names but no contacts.');
    if (rows.length > MAX_CONTACT_CSV_ROWS) {
        throw new Error('Up to 10,000 contacts can be imported at a time. Split the list and import each part.');
    }
    const width = hasHeadings
        ? all[headingAt].values.length
        : rows.reduce((widest, { values }) => Math.max(widest, values.length), 0);
    if (width > MAX_CONTACT_CSV_COLUMNS) {
        throw new Error(`CSV files are limited to ${MAX_CONTACT_CSV_COLUMNS} columns.`);
    }
    const columns = Array.from({ length: width }, (_, index) =>
        (hasHeadings && all[headingAt].values[index].trim()) || `Column ${index + 1}`);
    return { columns, rows, uses: guessUses(columns, rows, hasHeadings), hasHeadings };
};

/* ---------- Making contacts ---------- */

// Marks that cannot be seen, which come along when text is copied from a web page or a phone.
// eslint-disable-next-line no-control-regex
const UNSEEN = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u200b\u200e\u200f\u202a-\u202e\u2060\u2066-\u2069\ufeff]/g;
const NOTHING = /^(#N\/A|#REF!|#VALUE!|#NAME\?|#DIV\/0!|#NULL!|#NUM!|N\/A|n\/a|NULL|-+|—)$/;

const clean = (value: string | undefined): string => {
    const text = (value ?? '').replace(UNSEEN, '').replace(/[\t\u00a0]/g, ' ').trim();
    if (NOTHING.test(text)) return '';
    // Our own export puts this mark before text that a spreadsheet would run as a formula.
    return /^'[\s]*[=+\-@]/.test(text) ? text.slice(1).trim() : text;
};

const NAME_ENDING = /^(jr|sr|ii|iii|iv|phd|md|dds|cpa|esq|inc|llc|ltd|co|corp|plc|pllc|pc|gmbh)\.?$/i;

const splitName = (name: string): [string, string] => {
    const turned = /^([^,]+),\s*([^,]+)$/.exec(name);
    if (turned && !NAME_ENDING.test(turned[2])) return [turned[2], turned[1].trim()];
    const [first, ...rest] = name.split(/\s+/);
    return [first, rest.join(' ')];
};

/** The first number of a cell, without its extension. Null when there is no number. */
const phoneOf = (value: string): string | null => {
    const parts = value
        .normalize('NFKC')
        .replace(/[\u2010-\u2015\u2212]/g, '-')
        .replace(/^tel:/i, '')
        .replace(/^(\d{7,})\.0$/, '$1')
        .split(/:::|[;,\n]| or /i)
        .map(part => part.trim())
        .filter(Boolean);
    // A slash sits between two numbers, or after the area code of one: 030/1234567.
    const [before, ...after] = (parts[0] ?? '').split('/').map(part => part.trim());
    const first = before.replace(/\D/g, '').length >= 7 ? before : [before, ...after].join(' ');
    const phone = first.replace(/\s*(extension|ext\.?|x|#)\s*\d+$/i, '').trim();
    return /^[+()\-.\s\d]+$/.test(phone) && phone.length <= 50 && phone.replace(/\D/g, '').length >= 3
        ? phone
        : null;
};

const tagsOf = (value: string): string[] => [...new Set(
    value.split(value.includes(':::') ? ':::' : value.includes(';') ? ';' : ',')
        .map(tag => tag.trim())
        // Google marks its own groups this way.
        .filter(tag => tag && !tag.startsWith('*')),
)];

export type RowNote = { row: number; who: string; text: string };
export type ContactImport = {
    ready: Array<{ row: number; contact: ImportContactData }>;
    /** Rows that say the same person twice. */
    repeated: RowNote[];
    leftOut: RowNote[];
    /** Rows that are imported without something the file had. */
    changed: RowNote[];
};

const nameOf = (contact: ImportContactData): string =>
    [contact.first_name, contact.last_name].filter(Boolean).join(' ')
    || contact.company || contact.email || '';

/** The same rule as the server: an email, or every detail that names the person. */
const personKey = (contact: ImportContactData): string => contact.email?.toLowerCase() ?? JSON.stringify([
    contact.first_name, contact.last_name, contact.company, contact.phone?.replace(/\D/g, ''), contact.street,
].map(value => (value ?? '').toLowerCase()));

const short = (value: string): string => (value.length > 40 ? `${value.slice(0, 40)}…` : value);

const readRow = (
    { values }: SheetRow,
    uses: ContactSheet['uses'],
): { contact: ImportContactData; notes: string[] } => {
    const found: Partial<Record<ColumnUse, string>> = {};
    uses.forEach((use, index) => {
        if (use && !found[use]) found[use] = clean(values[index]) || undefined;
    });
    const contact: ImportContactData = {};
    const notes: string[] = [];

    if (found.full_name && !found.first_name && !found.last_name) {
        [found.first_name, found.last_name] = splitName(found.full_name);
    }
    if (found.street_2) found.street = [found.street, found.street_2].filter(Boolean).join(', ');

    (Object.keys(MAX_LENGTH) as Array<keyof typeof MAX_LENGTH>).forEach((field) => {
        const value = found[field];
        if (!value) return;
        contact[field] = value.slice(0, MAX_LENGTH[field]).trim();
        if (value.length > MAX_LENGTH[field]) {
            const label = COLUMN_USES.find(use => use.value === field)?.label;
            notes.push(`${label} cut to ${MAX_LENGTH[field]} characters`);
        }
    });
    if (found.email) {
        const emails = [...new Set(found.email.match(EMAIL) ?? [])].filter(email => email.length <= 255);
        if (emails[0]) contact.email = emails[0];
        else notes.push(`Email left off: “${short(found.email)}”`);
        if (emails.length > 1) notes.push(`First of ${emails.length} emails kept: ${emails[0]}`);
    }
    if (found.phone) {
        const phone = phoneOf(found.phone);
        if (!phone) notes.push(`Phone left off: “${short(found.phone)}”`);
        else {
            contact.phone = phone;
            if (phone.replace(/\D/g, '') !== found.phone.normalize('NFKC').replace(/\.0$/, '').replace(/\D/g, '')) {
                notes.push(`Phone kept as ${phone}, from “${short(found.phone)}”`);
            }
        }
    }
    if (found.status) {
        const status = found.status.toLowerCase();
        if (STATUSES.has(status)) contact.status = status;
        else notes.push(`Status “${short(found.status)}” set to active`);
    }
    if (found.tags) {
        const tags = tagsOf(found.tags);
        const kept = tags.filter(tag => tag.length <= 50).slice(0, 50);
        if (kept.length > 0) contact.tags = kept.join(';');
        if (kept.length < tags.length) notes.push(`${tags.length - kept.length} tags left off`);
    }
    return { contact, notes };
};

/** What an import of this list will do, row by row, before anything is sent. */
export const planImport = (
    { columns, rows }: Pick<ContactSheet, 'columns' | 'rows'>,
    uses: ContactSheet['uses'],
    skipRepeats = true,
): ContactImport => {
    const plan: ContactImport = { ready: [], repeated: [], leftOut: [], changed: [] };
    const seen = new Map<string, number>();
    rows.forEach((source) => {
        const { row, values } = source;
        const { contact, notes } = readRow(source, uses);
        const who = nameOf(contact);
        if (values.slice(columns.length).some(value => value.trim())) {
            // A stray comma has pushed this row's values under the wrong names.
            plan.leftOut.push({ row, who, text: 'More values than columns' });
            return;
        }
        if (!who) {
            plan.leftOut.push({ row, who, text: ['No name, email or company', ...notes].join('. ') });
            return;
        }
        const key = personKey(contact);
        const first = seen.get(key);
        if (skipRepeats && first !== undefined) {
            plan.repeated.push({ row, who, text: `Same as row ${first}` });
            return;
        }
        seen.set(key, first ?? row);
        plan.ready.push({ row, contact });
        if (notes.length > 0) plan.changed.push({ row, who, text: notes.join('. ') });
    });
    return plan;
};
