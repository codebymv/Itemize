import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import { GetStartedCard } from './GetStartedCard'
import { LaunchContext, projectAccess, type LaunchAccess } from '@/contexts/launch-access'

const LAUNCH_SET = ['private', 'settings', 'export', 'crm', 'estimates', 'invoices', 'manualPayments']

const renderCard = (access: LaunchAccess) => {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })

  render(
    <QueryClientProvider client={queryClient}>
      <LaunchContext.Provider value={access}>
        <MemoryRouter>
          <GetStartedCard />
        </MemoryRouter>
      </LaunchContext.Provider>
    </QueryClientProvider>,
  )
  return queryClient
}

vi.mock('@/hooks/useOrganization', () => ({ useOrganization: () => ({ organizationId: 7 }) }))
vi.mock('@/services/getStartedGraphql', () => ({
  dismissGetStartedViaGraphql: vi.fn(),
}))
vi.mock('@/services/organizationBootstrapGraphql', () => ({
  organizationBootstrapQueryKey: (organizationId: number) => ['organization-bootstrap', organizationId],
  getOrganizationBootstrapViaGraphql: vi.fn().mockResolvedValue({
    billingStatus: {},
    onboardingProgress: {},
    getStartedProgress: {
      dismissed: false,
      completedCount: 1,
      totalCount: 3,
      steps: [
        { id: 'first_contact', completed: true, completedAt: null, href: '/contacts' },
        { id: 'first_artifact', completed: false, completedAt: null, href: '/estimates/new' },
        { id: 'first_send', completed: false, completedAt: null, href: '/estimates' },
      ],
    },
  }),
}))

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
    expect(screen.getByText('Give your first estimate a real recipient').parentElement).toHaveClass(
      '@[35rem]:flex',
      '@[35rem]:justify-between',
    )
    expect(screen.getByText('Give your first estimate a real recipient')).toHaveClass(
      '@[35rem]:text-right',
    )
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
})
