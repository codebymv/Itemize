import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ContactDetailPage } from '@/pages/contacts/ContactDetailPage';
import { TooltipProvider } from '@/components/ui/tooltip';
import { EstimateEditorPage } from './EstimateEditorPage';
import { ESTIMATE_PREFILL_STATE } from '@/lib/workspaceActions';

const contactsApi = vi.hoisted(() => ({
  getContact: vi.fn(),
  getContactDetailBootstrap: vi.fn(),
  getContacts: vi.fn(),
  deleteContact: vi.fn(),
  getContactActivities: vi.fn(),
  addContactActivity: vi.fn(),
  getContactContent: vi.fn(),
}));

const invoicesApi = vi.hoisted(() => ({
  getProducts: vi.fn(),
  getPaymentSettings: vi.fn(),
}));

const estimatesApi = vi.hoisted(() => ({
  convertEstimateToInvoice: vi.fn(),
  createEstimate: vi.fn(),
  getEstimate: vi.fn(),
  sendEstimate: vi.fn(),
  updateEstimate: vi.fn(),
}));

const editorApi = vi.hoisted(() => ({
  getEstimateEditorBootstrapViaGraphql: vi.fn(),
}));

const toast = vi.hoisted(() => vi.fn());

vi.mock('@/services/contactsApi', () => contactsApi);
vi.mock('@/services/invoicesApi', () => invoicesApi);
vi.mock('@/services/estimatesApi', () => estimatesApi);
vi.mock('@/services/salesDocumentEditorGraphql', () => editorApi);
vi.mock('@/hooks/useOrganization', () => ({
  useOrganization: () => ({ organizationId: 42 }),
}));
vi.mock('@/hooks/use-toast', () => ({
  useToast: () => ({ toast }),
}));
vi.mock('@/components/layout/PageLayout', () => ({
  PageLayout: ({
    children,
    pageActions,
    headerTools,
  }: {
    children: React.ReactNode;
    pageActions?: React.ReactNode;
    headerTools?: { secondaryAction?: React.ReactNode; primaryAction?: React.ReactNode };
  }) => (
    <TooltipProvider>
      <div data-testid="page-actions">{pageActions ?? headerTools?.primaryAction}</div>
      <div data-testid="secondary-actions">{headerTools?.secondaryAction}</div>
      {children}
    </TooltipProvider>
  ),
}));

const contact = {
  id: 17,
  organization_id: 42,
  first_name: 'Ada',
  last_name: 'Lovelace',
  email: 'ada@example.com',
  phone: '602-555-0117',
  company: 'Analytical Engines',
  job_title: 'Founder',
  address: {
    street: '123 Main St',
    city: 'Phoenix',
    state: 'AZ',
    zip: '85001',
    country: 'US',
  },
  source: 'manual' as const,
  status: 'active' as const,
  custom_fields: {},
  tags: [],
  created_at: '2026-08-01T00:00:00.000Z',
  updated_at: '2026-08-01T00:00:00.000Z',
};

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="location">{location.pathname}{location.search}</div>;
}

const renderApp = (ui: React.ReactNode) => {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>,
  );
};

describe('contact to estimate handoff', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    contactsApi.getContact.mockResolvedValue(contact);
    contactsApi.getContactDetailBootstrap.mockResolvedValue({
      contact,
      activities: [],
      relatedContent: {
        lists: [],
        notes: [],
        whiteboards: [],
        wireframes: [],
        frames: [],
      },
    });
    contactsApi.getContacts.mockResolvedValue([]);
    contactsApi.getContactActivities.mockResolvedValue([]);
    contactsApi.getContactContent.mockResolvedValue({
      lists: [],
      notes: [],
      whiteboards: [],
      wireframes: [],
      frames: [],
    });
    invoicesApi.getProducts.mockResolvedValue([]);
    invoicesApi.getPaymentSettings.mockResolvedValue({ default_currency: 'GBP' });
    editorApi.getEstimateEditorBootstrapViaGraphql.mockResolvedValue({
      contacts: [],
      estimate: null,
      initialContact: null,
    });
  });

  it('promotes one responsive Create Estimate shell action and passes only contactId', async () => {
    renderApp(
      <MemoryRouter initialEntries={['/contacts/17']}>
        <Routes>
          <Route path="/contacts/:id" element={<ContactDetailPage />} />
          <Route path="*" element={<LocationProbe />} />
        </Routes>
      </MemoryRouter>,
    );

    const createEstimateActions = await screen.findAllByRole('button', {
      name: /create estimate/i,
    });
    expect(contactsApi.getContactDetailBootstrap).toHaveBeenCalledWith(
      17,
      42,
      expect.any(AbortSignal),
    );
    expect(createEstimateActions).toHaveLength(2);
    expect(screen.getByTestId('page-actions')).toContainElement(createEstimateActions[0]);

    fireEvent.click(createEstimateActions[0]);

    expect(await screen.findByTestId('location')).toHaveTextContent(
      '/estimates/new?contactId=17',
    );
    expect(screen.getByTestId('location')).not.toHaveTextContent('ada@example.com');
  });

  it('loads the authoritative contact and prefills the new estimate', async () => {
    editorApi.getEstimateEditorBootstrapViaGraphql.mockResolvedValue({
      contacts: [],
      estimate: null,
      initialContact: contact,
    });
    renderApp(
      <MemoryRouter initialEntries={['/estimates/new?contactId=17']}>
        <Routes>
          <Route path="/estimates/:id" element={<EstimateEditorPage />} />
        </Routes>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(editorApi.getEstimateEditorBootstrapViaGraphql)
        .toHaveBeenCalledWith(42, null, 17, expect.any(AbortSignal));
    });

    await waitFor(() => {
      expect(document.querySelector('#estimate-customer-name')).toHaveValue('Ada Lovelace');
      expect(document.querySelector('#estimate-customer-email')).toHaveValue('ada@example.com');
      expect(document.querySelector('#estimate-customer-phone')).toHaveValue('602-555-0117');
      expect(document.querySelector('#estimate-customer-address')).toHaveValue(
        '123 Main St, Phoenix, AZ, 85001, US',
      );
    });
  });

  it('prefills line items handed over by a list through router state, with the client from the URL', async () => {
    editorApi.getEstimateEditorBootstrapViaGraphql.mockResolvedValue({
      contacts: [],
      estimate: null,
      initialContact: contact,
    });
    renderApp(
      <MemoryRouter
        initialEntries={[{
          pathname: '/estimates/new',
          search: '?contactId=17',
          state: {
            [ESTIMATE_PREFILL_STATE]: {
              source: { type: 'list', id: 'list-7', title: 'Kitchen scope' },
              lineItems: [{ name: 'Demo old cabinets' }, { name: 'Tile per $INV-0012' }],
            },
          },
        }]}
      >
        <Routes>
          <Route path="/estimates/:id" element={<EstimateEditorPage />} />
        </Routes>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(document.querySelector('#estimate-customer-name')).toHaveValue('Ada Lovelace');
    });
    const names = Array.from(document.querySelectorAll<HTMLInputElement>('input[placeholder="Item name"]'))
      .map((input) => input.value);
    expect(names).toEqual(['Demo old cabinets', 'Tile per $INV-0012']);
  });

  it('duplicates an accepted estimate as a fresh draft in the same currency', async () => {
    estimatesApi.getEstimate.mockResolvedValue({
      id: 9, estimate_number: 'EST-00009', status: 'accepted', currency: 'EUR', contact_id: 17,
      customer_name: 'Ada Lovelace', customer_email: 'ada@example.com', issue_date: '2026-01-05', valid_until: '2026-02-04',
      discount_type: 'fixed', discount_value: 5, notes: 'Two visits', terms_and_conditions: 'Half up front',
      items: [{ name: 'Tile the kitchen', description: '', quantity: 2, unit_price: 40, tax_rate: 0 }],
    });
    estimatesApi.createEstimate.mockResolvedValue({ id: 10 });
    renderApp(
      <MemoryRouter initialEntries={['/estimates/new?copy=9']}>
        <Routes>
          <Route path="/estimates/new" element={<EstimateEditorPage />} />
          <Route path="*" element={<LocationProbe />} />
        </Routes>
      </MemoryRouter>,
    );

    const create = (await screen.findAllByRole('button', { name: 'Create estimate' }))[0];
    expect(create).toBeEnabled();
    expect(estimatesApi.getEstimate).toHaveBeenCalledWith(9, 42);
    expect(screen.queryByText('EST-00009')).toBeNull();
    fireEvent.click(create);
    await waitFor(() => expect(estimatesApi.createEstimate).toHaveBeenCalledTimes(1));
    const [input] = estimatesApi.createEstimate.mock.calls[0];
    expect(input).toMatchObject({
      currency: 'EUR', contact_id: 17, notes: 'Two visits', terms_and_conditions: 'Half up front', discount_value: 5,
      items: [{ name: 'Tile the kitchen', quantity: 2, unit_price: 40 }],
    });
    expect(input.valid_until > new Date().toISOString().slice(0, 10)).toBe(true);
  });

  it('starts a new estimate in the workspace currency', async () => {
    renderApp(
      <MemoryRouter initialEntries={['/estimates/new']}>
        <Routes><Route path="/estimates/new" element={<EstimateEditorPage />} /></Routes>
      </MemoryRouter>,
    );
    expect(await screen.findByRole('combobox', { name: 'Currency' })).toHaveTextContent('GBP');
  });

  it('ignores malformed contact identifiers', async () => {
    renderApp(
      <MemoryRouter initialEntries={['/estimates/new?contactId=17-invalid']}>
        <Routes>
          <Route path="/estimates/:id" element={<EstimateEditorPage />} />
        </Routes>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(editorApi.getEstimateEditorBootstrapViaGraphql)
        .toHaveBeenCalledWith(42, null, null, expect.any(AbortSignal));
    });
    await waitFor(() => {
      expect(document.querySelector('#estimate-customer-name')).toHaveValue('');
    });
  });
});
