import { fireEvent, render, screen } from '@testing-library/react';
import { Link, MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it } from 'vitest';

import { PageTitle } from './PageTitle';

describe('PageTitle', () => {
  beforeEach(() => { document.title = 'Itemize | Home title'; });

  it('names the tab after the page and announces only pages opened inside the app', () => {
    render(
      <MemoryRouter initialEntries={['/invoices']}>
        <PageTitle />
        <Link to="/estimates">Estimates link</Link>
        <Link to="/home">Home link</Link>
      </MemoryRouter>,
    );

    expect(document.title).toBe('Invoices | Itemize');
    expect(screen.getByRole('status')).toBeEmptyDOMElement();

    fireEvent.click(screen.getByText('Estimates link'));
    expect(document.title).toBe('Estimates | Itemize');
    expect(screen.getByRole('status')).toHaveTextContent('Estimates');

    fireEvent.click(screen.getByText('Home link'));
    expect(document.title).toBe('Itemize | Home title');
  });

  it('returns to the home title when the server had already named the first page', () => {
    document.title = 'Help | Itemize';
    document.documentElement.dataset.homeTitle = 'Itemize | Home title';
    render(
      <MemoryRouter initialEntries={['/help']}>
        <PageTitle />
        <Link to="/home">Home link</Link>
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByText('Home link'));
    expect(document.title).toBe('Itemize | Home title');
    delete document.documentElement.dataset.homeTitle;
  });
});
