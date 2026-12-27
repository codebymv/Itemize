import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { GetStartedCard } from './GetStartedCard'
import { LaunchContext, projectAccess, type LaunchAccess } from '@/contexts/launch-access'
import { ReadOnlyArea } from '@/contexts/read-only-area'

const LAUNCH_SET = ['private', 'settings', 'export', 'crm', 'estimates', 'invoices', 'manualPayments']

const fixture = vi.hoisted(() => ({ area: false as boolean | 'ended', clientAdded: true }))
const Where = () => <output>{useLocation().pathname}</output>
const filled = () => screen.getAllByRole('button').filter((button) => button.classList.contains('bg-primary')).map((button) => button.textContent)

const renderCard = (access: LaunchAccess) => {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })

  render(
    <QueryClientProvider client={queryClient}>
      <LaunchContext.Provider value={access}>
        <MemoryRouter initialEntries={['/dashboard']}>
          <ReadOnlyArea.Provider value={fixture.area}><GetStartedCard /></ReadOnlyArea.Provider>
          <Where />
        </MemoryRouter>
      </LaunchContext.Provider>
    </QueryClientProvider>,
  )
  return queryClient
}

vi.mock('@/hooks/useOrganization', () => ({ useOrganization: () => ({ organizationId: 7, organization: {} }) }))
vi.mock('@/services/getStartedGraphql', () => ({
  dismissGetStartedViaGraphql: vi.fn(),
}))
vi.mock('@/services/organizationBootstrapGraphql', () => ({
  organizationBootstrapQueryKey: (organizationId: number) => ['organization-bootstrap', organizationId],
  getStartedStaleTime: 0,
  getOrganizationBootstrapViaGraphql: vi.fn(async () => ({
    billingStatus: {},
    onboardingProgress: {},
    getStartedProgress: {
      dismissed: false,
      completedCount: fixture.clientAdded ? 1 : 0,
      totalCount: 3,
      steps: [
        { id: 'first_contact', completed: fixture.clientAdded, completedAt: null, href: '/contacts' },
        { id: 'first_artifact', completed: false, completedAt: null, href: '/estimates/new' },
        { id: 'first_send', completed: false, completedAt: null, href: '/estimates' },
      ],
    },
  })),
}))

beforeEach(() => { Object.assign(fixture, { area: false, clientAdded: true }) })

describe('GetStartedCard', () => {
  it('keeps the business journey concise without the former subtitle', async () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })

    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <GetStartedCard />
        </MemoryRouter>
      </QueryClientProvider>,
    )

    expect(await screen.findByText('Get your first client approval')).toBeInTheDocument()
    expect(screen.queryByText('Follow one simple path from client to sent estimate.')).not.toBeInTheDocument()
    expect(screen.getByText('1/3 complete')).toBeInTheDocument()
    expect(screen.queryByText('Give your first estimate a real recipient')).not.toBeInTheDocument()
  })

  it('leaves out the send step when sending estimates is not offered', async () => {
    renderCard(projectAccess(LAUNCH_SET))

    expect(await screen.findByText('Set up your first estimate')).toBeInTheDocument()
    expect(screen.queryByText('Get your first client approval')).not.toBeInTheDocument()
    expect(screen.getByText('1/2 complete')).toBeInTheDocument()
    expect(screen.getByText('Add a client')).toBeInTheDocument()
    expect(screen.getByText('Create an estimate')).toBeInTheDocument()
    expect(screen.queryByText('Send it to your client')).not.toBeInTheDocument()
  })

  it('keeps the send step once sending estimates is offered', async () => {
    renderCard(projectAccess([...LAUNCH_SET, 'estimateDelivery']))

    expect(await screen.findByText('Get your first client approval')).toBeInTheDocument()
    expect(screen.getByText('1/3 complete')).toBeInTheDocument()
    expect(screen.getByText('Send it to your client')).toBeInTheDocument()
  })

  it('steps aside when the only steps left lead to tools the workspace is not offered', async () => {
    const queryClient = renderCard(projectAccess(['private', 'settings', 'crm']))

    await waitFor(() => expect(queryClient.getQueryData(['organization-bootstrap', 7])).toBeTruthy())
    expect(screen.queryByText('Add a client')).not.toBeInTheDocument()
    expect(screen.queryByText('Create an estimate')).not.toBeInTheDocument()
    expect(screen.queryByText('Send it to your client')).not.toBeInTheDocument()
  })

  it('gives every open step its button, and fills only the current one', async () => {
    fixture.clientAdded = false
    renderCard(projectAccess([...LAUNCH_SET, 'bulk']))

    const estimate = await screen.findByRole('button', { name: 'Create estimate' })
    expect(filled()).toEqual(['Add client'])
    expect(document.querySelector('[class*="opacity-"]:not(button):not(button *)')).toBeNull()
    expect(screen.getByRole('link', { name: 'Bring your customers from a file' })).toHaveAttribute('href', '/contacts')
    await userEvent.click(estimate)
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('/estimates/new'))
  })

  it('offers the file only while a client is still to be added, and only where it can be read', async () => {
    renderCard(projectAccess([...LAUNCH_SET, 'bulk']))
    expect(await screen.findByRole('button', { name: 'Create estimate' })).toBeInTheDocument()
    expect(filled()).toEqual(['Create estimate'])
    expect(screen.queryByRole('button', { name: 'Add client' })).toBeNull()
    expect(screen.queryByRole('link')).toBeNull()
  })

  it('has no file link without the import', async () => {
    fixture.clientAdded = false
    renderCard(projectAccess(LAUNCH_SET))
    expect(await screen.findByRole('button', { name: 'Add client' })).toBeInTheDocument()
    expect(screen.queryByRole('link')).toBeNull()
  })

  it.each([['somebody who may only look', true], ['a workspace whose plan ended', 'ended']] as const)('has no steps for %s', async (_who, area) => {
    fixture.area = area
    const queryClient = renderCard(projectAccess(LAUNCH_SET))
    await waitFor(() => expect(queryClient.getQueryData(['organization-bootstrap', 7])).toBeTruthy())
    expect(screen.queryByRole('button')).toBeNull()
  })
})
