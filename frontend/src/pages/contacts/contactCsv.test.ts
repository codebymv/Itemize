import {
    decodeSheet,
    MAX_CONTACT_CSV_BYTES,
    MAX_CONTACT_CSV_COLUMNS,
    MAX_CONTACT_CSV_ROWS,
    planImport,
    readSheet,
} from './contactCsv';

const plan = (text: string) => {
    const sheet = readSheet(text);
    return planImport(sheet, sheet.uses);
};
const contacts = (text: string) => plan(text).ready.map(({ contact }) => contact);
const bytes = (...values: number[]) => new Uint8Array(values).buffer;

describe('reading a contact list', () => {
    it('parses aliases, CRLF, escaped quotes, commas, and quoted newlines', () => {
        expect(contacts(
            '\uFEFFFirst Name,Email Address,Company,Tags\r\n'
            + '"Ada","ADA@EXAMPLE.TEST","Analytical, Inc.","vip;lead"\r\n'
            + '"Grace ""Amazing""","grace@example.test","Line one\nLine two",""\r\n',
        )).toEqual([
            { first_name: 'Ada', email: 'ADA@EXAMPLE.TEST', company: 'Analytical, Inc.', tags: 'vip;lead' },
            { first_name: 'Grace "Amazing"', email: 'grace@example.test', company: 'Line one\nLine two' },
        ]);
    });

    it.each([
        ['semicolons', 'Name;Email\nAda Lovelace;ada@example.test\n'],
        ['tabs', 'Name\tEmail\nAda Lovelace\tada@example.test\n'],
        ['bars', 'Name|Email\nAda Lovelace|ada@example.test\n'],
        ['a declared separator', 'sep=;\nName;Email\nAda Lovelace;ada@example.test\n'],
        ['old Mac line ends', 'Name,Email\rAda Lovelace,ada@example.test\r'],
        ['a space before the quotes', 'Name, Email\n"Lovelace, Ada", "ada@example.test"\n'],
    ])('reads %s', (_, text) => {
        expect(contacts(text)).toEqual([{ first_name: 'Ada', last_name: 'Lovelace', email: 'ada@example.test' }]);
    });

    it('keeps accents from UTF-8, UTF-16 and older Windows files', () => {
        const text = 'Name\nZoë Peña\n';
        const utf16 = new Uint8Array([0xff, 0xfe, ...[...text].flatMap(letter => [letter.charCodeAt(0) & 255, letter.charCodeAt(0) >> 8])]);
        const windows = new Uint8Array([...text].map(letter => letter.charCodeAt(0)));
        [new TextEncoder().encode(text), utf16, utf16.slice(2), windows].forEach((file) => {
            expect(contacts(decodeSheet(file.slice().buffer))).toEqual([{ first_name: 'Zoë', last_name: 'Peña' }]);
        });
    });

    it('says what to do with a file that is not a CSV', () => {
        expect(() => decodeSheet(bytes(0x50, 0x4b, 3, 4))).toThrow('Save this spreadsheet as a CSV file');
        expect(() => decodeSheet(bytes(0xd0, 0xcf, 0x11, 0xe0))).toThrow('Save this spreadsheet as a CSV file');
        expect(() => decodeSheet(bytes(0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 13))).toThrow('not a CSV');
        expect(() => decodeSheet(new ArrayBuffer(MAX_CONTACT_CSV_BYTES + 1))).toThrow('limited to 5 MB');
        expect(() => readSheet('\n , \n')).toThrow('empty');
        expect(() => readSheet('Name,Email\n')).toThrow('no contacts');
    });

    it('names the row with a quote that is never closed', () => {
        expect(() => readSheet('First Name,Email\nAda,a@example.test\n"Unclosed,person@example.test\n'))
            .toThrow('Row 3 has a quote mark that is never closed');
    });

    it('enforces row and column limits', () => {
        expect(() => readSheet(`${Array.from({ length: MAX_CONTACT_CSV_COLUMNS + 1 }, (_, index) => `Column ${index}`).join(',')}\nvalue\n`))
            .toThrow(`limited to ${MAX_CONTACT_CSV_COLUMNS} columns`);
        expect(() => readSheet(`First Name\n${Array.from({ length: MAX_CONTACT_CSV_ROWS + 1 }, () => 'Ada').join('\n')}`))
            .toThrow('Up to 10,000 contacts');
    });
});

describe('knowing what each column holds', () => {
    it('ignores unknown columns and takes the first value when two hold the same thing', () => {
        expect(contacts('First Name,Favorite Color,Email\nAda,Blue,ada@example.test\n'))
            .toEqual([{ first_name: 'Ada', email: 'ada@example.test' }]);
        expect(contacts('Name,Email,E-mail 2 Address\nAda,one@example.test,two@example.test\nBo,,two@example.test\n'))
            .toEqual([{ first_name: 'Ada', email: 'one@example.test' }, { first_name: 'Bo', email: 'two@example.test' }]);
    });

    it('reads a Google Contacts export', () => {
        expect(contacts(
            'First Name,Middle Name,Last Name,Organization Name,Organization Title,Labels,E-mail 1 - Label,E-mail 1 - Value,Phone 1 - Value,Address 1 - Street,Address 1 - City,Address 1 - Region,Address 1 - Postal Code,Address 1 - Country\n'
            + 'Ada,B,Lovelace,Analytical,Engineer,* myContacts ::: VIP ::: Lead,Work,ada@example.test ::: a2@example.test,+44 20 7946 0000,1 Mill Ln,London,Greater London,SW1,UK\n',
        )).toEqual([{
            first_name: 'Ada', last_name: 'Lovelace', company: 'Analytical', job_title: 'Engineer', tags: 'VIP;Lead',
            email: 'ada@example.test', phone: '+44 20 7946 0000',
            street: '1 Mill Ln', city: 'London', state: 'Greater London', zip: 'SW1', country: 'UK',
        }]);
    });

    it('reads an Outlook export without mixing the work and home addresses', () => {
        const [first, second] = contacts(
            'Title,First Name,Last Name,Company,Job Title,Business Street,Business City,Home Street,Home City,Home Phone,Mobile Phone,E-mail Address\n'
            + 'Ms.,Ada,Lovelace,Analytical,Engineer,1 Mill Ln,London,9 Home Rd,,,555 0100,ada@example.test\n'
            + 'Mr.,Bo,Diaz,,,2 Office Pk,Tucson,,Phoenix,555 0101,555 0102,bo@example.test\n',
        );
        expect(first).toMatchObject({ job_title: 'Engineer', street: '1 Mill Ln', city: 'London', phone: '555 0100' });
        expect(second).toMatchObject({ street: '2 Office Pk', city: 'Tucson', phone: '555 0101' });
        expect(second).not.toHaveProperty('job_title');
    });

    it('takes a customer name for the company when the person has columns of their own', () => {
        expect(contacts('customer_name,contact_first_name,contact_last_name,email,address_line_1,address_line_2\nAcme,Ada,Lovelace,a@example.test,1 Mill Ln,Floor 2\n'))
            .toEqual([{ company: 'Acme', first_name: 'Ada', last_name: 'Lovelace', email: 'a@example.test', street: '1 Mill Ln, Floor 2' }]);
    });

    it('finds the headings under a title, and rows keep the number the spreadsheet shows', () => {
        const sheet = readSheet('Client list 2026,,\n,,\nName,Email,Phone\nAda,ada@example.test,1\nBo,bo@example.test,555 0100\n');
        expect(sheet.columns).toEqual(['Name', 'Email', 'Phone']);
        expect(sheet.rows.map(({ row }) => row)).toEqual([4, 5]);
    });

    it('reads a list with no headings, and headings it does not know', () => {
        const bare = readSheet('Ada,ada@example.test,(555) 010-0100\nBo,bo@example.test,555-010-0101\n');
        expect(bare).toMatchObject({ hasHeadings: false, columns: ['Column 1', 'Column 2', 'Column 3'], uses: [null, 'email', 'phone'] });
        expect(bare.rows).toHaveLength(2);

        const odd = readSheet('Quién,Dónde escribir\nAda Lovelace,ada@example.test\n');
        expect(odd).toMatchObject({ hasHeadings: true, uses: [null, 'email'] });
        expect(planImport(odd, ['full_name', 'email']).ready[0].contact)
            .toEqual({ first_name: 'Ada', last_name: 'Lovelace', email: 'ada@example.test' });

        // The person can say which it is.
        expect(readSheet('Ada,Tucson\nBo,Phoenix\n', false).rows).toHaveLength(2);
        expect(readSheet('Ada,Tucson\nBo,Phoenix\n').rows).toHaveLength(1);
    });

    it("leaves out somebody else's status column", () => {
        expect(readSheet('Name,Status\nAda,Lead\nBo,Paid\n').uses).toEqual(['full_name', null]);
        expect(plan('Name,Status\nAda,Active\nBo,ARCHIVED\nCy,Lead\n')).toMatchObject({
            ready: [{ contact: { status: 'active' } }, { contact: { status: 'archived' } }, { contact: { first_name: 'Cy' } }],
            changed: [{ row: 4, text: 'Status “Lead” set to active' }],
        });
    });
});

describe('planning an import', () => {
    it('keeps people whose email or phone cannot be used, and says what was left off', () => {
        const result = plan(
            'Name,Email,Phone\n'
            + 'Ada,not an email,5.55E+09\n'
            + 'Bo,"Bo <bo@example.test>; b2@example.test",555 0100 ext. 5\n'
            + 'Cy,mailto:cy@example.test,5205550100.0\n'
            + 'Di,,+1\u00a0(520)\u2011555\u20110100\u200b\n'
            + 'Ed,,030/1234567\n'
            + 'Flo,,555-010-0103 / 555-010-0104\n',
        );
        expect(result.ready.map(({ contact }) => contact)).toEqual([
            { first_name: 'Ada' },
            { first_name: 'Bo', email: 'bo@example.test', phone: '555 0100' },
            { first_name: 'Cy', email: 'cy@example.test', phone: '5205550100' },
            { first_name: 'Di', phone: '+1 (520)-555-0100' },
            { first_name: 'Ed', phone: '030 1234567' },
            { first_name: 'Flo', phone: '555-010-0103' },
        ]);
        expect(result.changed).toEqual([
            { row: 2, who: 'Ada', text: 'Email left off: “not an email”. Phone left off: “5.55E+09”' },
            { row: 3, who: 'Bo', text: 'First of 2 emails kept: bo@example.test. Phone kept as 555 0100, from “555 0100 ext. 5”' },
            { row: 7, who: 'Flo', text: 'Phone kept as 555-010-0103, from “555-010-0103 / 555-010-0104”' },
        ]);
    });

    it('leaves out rows that name nobody and rows a stray comma has shifted', () => {
        const result = plan('Name,Email,City\n,,Tucson\nAda,ada@example.test,Tucson\nBo,bo@example.test,Tucson, AZ\nCy,bad,,,\n#N/A,-,\n');
        expect(result.ready.map(({ row }) => row)).toEqual([3, 5]);
        expect(result.leftOut).toEqual([
            { row: 2, who: '', text: 'No name, email or company' },
            { row: 4, who: 'Bo', text: 'More values than columns' },
            { row: 6, who: '', text: 'No name, email or company' },
        ]);
    });

    it('skips repeats by email, or by every detail when there is no email', () => {
        const text = 'Name,Email,Phone\nAda,ada@example.test,\nA. Lovelace,ADA@example.test,\nBo Diaz,,555-0100\nBo Diaz,,(555) 0100\nBo Diaz,,555-0199\n';
        expect(plan(text).ready.map(({ row }) => row)).toEqual([2, 4, 6]);
        expect(plan(text).repeated).toEqual([
            { row: 3, who: 'A. Lovelace', text: 'Same as row 2' },
            { row: 5, who: 'Bo Diaz', text: 'Same as row 4' },
        ]);
        const sheet = readSheet(text);
        expect(planImport(sheet, sheet.uses, false).ready).toHaveLength(5);
    });

    it('treats a formula as plain text and undoes the mark our export adds', () => {
        expect(contacts(`First Name,Company,Phone,Email\n"=HYPERLINK(""http://x.test"",""Pay"")",'=1+1,'+1 520 555 0100,a@example.test\nO'Neil,'Quoted',,b@example.test\n`))
            .toEqual([
                { first_name: '=HYPERLINK("http://x.test","Pay")', company: '=1+1', phone: '+1 520 555 0100', email: 'a@example.test' },
                { first_name: "O'Neil", company: "'Quoted'", email: 'b@example.test' },
            ]);
    });

    it('splits names the way people write them and cuts what is too long', () => {
        expect(contacts('Name\n"Lovelace, Ada"\n"Acme Tools, LLC"\nMaria de la Cruz\n李小龙\n')).toEqual([
            { first_name: 'Ada', last_name: 'Lovelace' },
            { first_name: 'Acme', last_name: 'Tools, LLC' },
            { first_name: 'Maria', last_name: 'de la Cruz' },
            { first_name: '李小龙' },
        ]);
        const long = plan(`Name,Company\nAda,${'x'.repeat(300)}\n`);
        expect(long.ready[0].contact.company).toHaveLength(200);
        expect(long.changed[0].text).toBe('Company cut to 200 characters');
    });
});
