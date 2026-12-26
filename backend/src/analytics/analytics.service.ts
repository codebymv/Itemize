import { Injectable } from '@nestjs/common';
import { AnalyticsRepository, DashboardSnapshotRows } from './analytics.repository';
import { itemizeGraphqlError } from '../common/graphql-error';
import {
  CommunicationAnalyticsPeriod,
  ContactAnalyticsPeriod,
  ConversionAnalyticsPeriod,
  DealAnalyticsPeriod,
  RevenueAnalyticsPeriod,
} from './analytics.enums';
import {
  BookingAnalytics,
  CommunicationStatsAnalytics,
  ContactTrendsAnalytics,
  ConversionAnalytics,
  DashboardAnalytics,
  DashboardFunnelStage,
  DealPerformanceAnalytics,
  PipelineDealAgeAnalytics,
  ReputationAnalytics,
  RevenueTrendsAnalytics,
  WorkflowPerformanceAnalytics,
} from './analytics.types';

type StageDefinition = { id: string; name: string; color: string };

@Injectable()
export class AnalyticsService {
  constructor(private readonly analytics: AnalyticsRepository) {}

  async dashboard(organizationId: number): Promise<DashboardAnalytics> {
    const snapshot = await this.analytics.dashboardSnapshot(organizationId);

    return {
      asOf: snapshot.asOf,
      reportingTimezone: snapshot.timeZone,
      contacts: {
        total: this.count(snapshot.contacts.total, 'contacts.total'),
        active: this.count(snapshot.contacts.active, 'contacts.active'),
        newThisMonth: this.count(
          snapshot.contacts.new_this_month,
          'contacts.newThisMonth',
        ),
        newThisWeek: this.count(
          snapshot.contacts.new_this_week,
          'contacts.newThisWeek',
        ),
        growth: snapshot.contactGrowth.map((row) => ({
          month: this.date(row.month, 'contacts.growth.month').toISOString(),
          count: this.count(row.count, 'contacts.growth.count'),
        })),
        recentContacts: snapshot.recentContacts.map((row) => {
          const email = this.optionalString(row.email);
          const name = [
            this.optionalString(row.first_name),
            this.optionalString(row.last_name),
          ].filter(Boolean).join(' ');
          return {
            id: this.id(row.id, 'contacts.recentContacts.id'),
            name: name || email || 'Unnamed Contact',
            email,
          };
        }),
      },
      deals: {
        total: this.count(snapshot.deals.total, 'deals.total'),
        open: this.count(snapshot.deals.open, 'deals.open'),
        won: this.count(snapshot.deals.won, 'deals.won'),
        lost: this.count(snapshot.deals.lost, 'deals.lost'),
        funnel: this.funnel(snapshot),
      },
      bookings: {
        total: this.count(snapshot.bookings.total, 'bookings.total'),
        confirmed: this.count(snapshot.bookings.confirmed, 'bookings.confirmed'),
        pending: this.count(snapshot.bookings.pending, 'bookings.pending'),
        cancelled: this.count(snapshot.bookings.cancelled, 'bookings.cancelled'),
        upcomingThisWeek: this.count(
          snapshot.bookings.upcoming_this_week,
          'bookings.upcomingThisWeek',
        ),
        upcomingToday: this.count(
          snapshot.bookings.upcoming_today,
          'bookings.upcomingToday',
        ),
      },
      tasks: {
        total: this.count(snapshot.tasks.total, 'tasks.total'),
        pending: this.count(snapshot.tasks.pending, 'tasks.pending'),
        inProgress: this.count(snapshot.tasks.in_progress, 'tasks.inProgress'),
        completed: this.count(snapshot.tasks.completed, 'tasks.completed'),
        overdue: this.count(snapshot.tasks.overdue, 'tasks.overdue'),
      },
      pipelines: {
        total: this.count(snapshot.pipelines.total, 'pipelines.total'),
      },
      recentActivity: snapshot.recentActivity.map((row) => ({
        id: this.id(row.id, 'recentActivity.id'),
        type: this.string(row.type, 'recentActivity.type'),
        title: this.string(row.title, 'recentActivity.title'),
        content: row.content ?? null,
        createdAt: this.date(row.created_at, 'recentActivity.createdAt'),
        contactId: row.contact_id === null || row.contact_id === undefined
          ? null
          : this.id(row.contact_id, 'recentActivity.contactId'),
      })),
      invoiceMetrics: {
        pending: this.count(snapshot.invoiceMetrics.pending, 'invoiceMetrics.pending'),
        overdue: this.count(snapshot.invoiceMetrics.overdue, 'invoiceMetrics.overdue'),
        paidThisMonth: this.number(
          snapshot.invoicesPaid[0]?.amount ?? 0,
          'invoiceMetrics.paidThisMonth',
        ),
        paidThisMonthByCurrency: snapshot.invoicesPaid.map((row) => ({
          currency: this.optionalString(row.currency) ?? 'USD',
          amount: this.number(row.amount, 'invoiceMetrics.paidThisMonthByCurrency.amount'),
        })),
        countThisMonth: this.count(
          snapshot.invoiceMetrics.invoice_count_this_month,
          'invoiceMetrics.countThisMonth',
        ),
        recentInvoices: snapshot.recentInvoices.map((row) => {
          const id = this.id(row.id, 'invoiceMetrics.recentInvoices.id');
          return {
            id,
            number: this.optionalString(row.invoice_number) ?? `INV-${id}`,
            amount: this.number(row.total, 'invoiceMetrics.recentInvoices.amount'),
            status: this.optionalString(row.status) ?? 'draft',
          };
        }),
      },
      signatureMetrics: {
        awaiting: this.count(
          snapshot.signatureMetrics.awaiting_signatures,
          'signatureMetrics.awaiting',
        ),
        signedThisWeek: this.count(
          snapshot.signatureMetrics.signed_this_week,
          'signatureMetrics.signedThisWeek',
        ),
        total: this.count(
          snapshot.signatureMetrics.total_signatures,
          'signatureMetrics.total',
        ),
        recentDocuments: snapshot.recentSignatures.map((row) => ({
          id: this.id(row.id, 'signatureMetrics.recentDocuments.id'),
          title: this.optionalString(row.title) ?? 'Document',
          status: this.optionalString(row.status) ?? 'draft',
          date: this.date(row.created_at, 'signatureMetrics.recentDocuments.date'),
        })),
      },
      workspaceMetrics: {
        activeItems: this.count(
          snapshot.workspaceMetrics.active_items,
          'workspaceMetrics.activeItems',
        ),
        lists: this.count(snapshot.workspaceMetrics.lists_count, 'workspaceMetrics.lists'),
        notes: this.count(snapshot.workspaceMetrics.notes_count, 'workspaceMetrics.notes'),
        recentItems: snapshot.recentWorkspace.map((row) => ({
          type: this.string(row.type, 'workspaceMetrics.recentItems.type'),
          title: this.optionalString(row.title) ?? 'Item',
          date: this.date(row.created_at, 'workspaceMetrics.recentItems.date'),
        })),
      },
    };
  }

  async contactTrends(
    organizationId: number,
    period: ContactAnalyticsPeriod = ContactAnalyticsPeriod.MONTHS_6,
  ): Promise<ContactTrendsAnalytics> {
    const config = {
      [ContactAnalyticsPeriod.DAYS_7]: { label: '7days', interval: '7 days', groupBy: 'day' },
      [ContactAnalyticsPeriod.DAYS_30]: { label: '30days', interval: '30 days', groupBy: 'day' },
      [ContactAnalyticsPeriod.MONTHS_6]: { label: '6months', interval: '6 months', groupBy: 'month' },
      [ContactAnalyticsPeriod.MONTHS_12]: { label: '12months', interval: '12 months', groupBy: 'month' },
    }[period];
    const snapshot = await this.analytics.contactTrends(
      organizationId,
      config.interval,
      config.groupBy,
    );
    return {
      asOf: snapshot.asOf,
      reportingTimezone: 'UTC',
      period: config.label,
      data: snapshot.data.map((row) => ({
        period: this.date(row.period, 'contactTrends.period').toISOString(),
        newContacts: this.count(row.new_contacts, 'contactTrends.newContacts'),
        withSource: this.count(row.with_source, 'contactTrends.withSource'),
      })),
    };
  }

  async dealPerformance(
    organizationId: number,
    period: DealAnalyticsPeriod = DealAnalyticsPeriod.MONTHS_6,
  ): Promise<DealPerformanceAnalytics> {
    const config = {
      [DealAnalyticsPeriod.DAYS_30]: { label: '30days', interval: '30 days' },
      [DealAnalyticsPeriod.MONTHS_6]: { label: '6months', interval: '6 months' },
      [DealAnalyticsPeriod.MONTHS_12]: { label: '12months', interval: '12 months' },
    }[period];
    const snapshot = await this.analytics.dealPerformance(organizationId, config.interval);
    const closedTotal = this.count(snapshot.data.closed_total, 'dealPerformance.closedTotal');
    const wonCount = this.count(snapshot.data.won_count, 'dealPerformance.wonCount');
    return {
      asOf: snapshot.asOf,
      period: config.label,
      metrics: {
        closedTotal,
        wonCount,
        lostCount: this.count(snapshot.data.lost_count, 'dealPerformance.lostCount'),
        winRate: this.percentage(wonCount, closedTotal),
        avgDealValue: this.number(snapshot.data.avg_deal_value, 'dealPerformance.avgDealValue'),
        totalRevenue: this.number(snapshot.data.total_revenue, 'dealPerformance.totalRevenue'),
        avgDaysToClose: Math.round(
          this.number(snapshot.data.avg_days_to_close, 'dealPerformance.avgDaysToClose'),
        ),
      },
    };
  }

  async conversionRates(
    organizationId: number,
    period: ConversionAnalyticsPeriod = ConversionAnalyticsPeriod.DAYS_30,
  ): Promise<ConversionAnalytics> {
    const config = {
      [ConversionAnalyticsPeriod.DAYS_7]: { label: '7days', interval: '7 days' },
      [ConversionAnalyticsPeriod.DAYS_30]: { label: '30days', interval: '30 days' },
      [ConversionAnalyticsPeriod.DAYS_90]: { label: '90days', interval: '90 days' },
      [ConversionAnalyticsPeriod.MONTHS_12]: { label: '12months', interval: '12 months' },
    }[period];
    const snapshot = await this.analytics.conversionRates(organizationId, config.interval);
    const totalClosed = this.count(
      snapshot.data.dealOutcomes.total_closed,
      'conversionRates.dealWinRate.totalClosed',
    );
    const won = this.count(snapshot.data.dealOutcomes.won, 'conversionRates.dealWinRate.won');
    const lost = this.count(snapshot.data.dealOutcomes.lost, 'conversionRates.dealWinRate.lost');
    const submissions = this.count(
      snapshot.data.formSubmissions.submissions,
      'conversionRates.formToContact.submissions',
    );
    const converted = this.count(
      snapshot.data.formSubmissions.converted,
      'conversionRates.formToContact.converted',
    );
    return {
      asOf: snapshot.asOf,
      reportingTimezone: 'UTC',
      period: config.label,
      dealWinRate: {
        rate: this.percentage(won, totalClosed),
        won,
        lost,
        totalClosed,
        valuesByCurrency: snapshot.data.dealValues.map((row) => ({
          currency: this.currency(row.currency, 'conversionRates.dealWinRate.currency'),
          wonValue: this.number(row.won_value, 'conversionRates.dealWinRate.wonValue'),
          lostValue: this.number(row.lost_value, 'conversionRates.dealWinRate.lostValue'),
        })),
      },
      formToContact: {
        rate: this.percentage(converted, submissions),
        submissions,
        converted,
      },
    };
  }

  async revenueTrends(
    organizationId: number,
    period: RevenueAnalyticsPeriod = RevenueAnalyticsPeriod.MONTHS_6,
  ): Promise<RevenueTrendsAnalytics> {
    const config = {
      [RevenueAnalyticsPeriod.DAYS_30]: {
        label: '30days',
        interval: '30 days',
        groupBy: 'day',
      },
      [RevenueAnalyticsPeriod.MONTHS_6]: {
        label: '6months',
        interval: '6 months',
        groupBy: 'month',
      },
      [RevenueAnalyticsPeriod.MONTHS_12]: {
        label: '12months',
        interval: '12 months',
        groupBy: 'month',
      },
    }[period];
    const snapshot = await this.analytics.revenueTrends(
      organizationId,
      config.interval,
      config.groupBy,
    );
    type Bucket = {
      period: Date;
      dealsWon: number;
      paymentsCount: number;
      bookedRevenue: number;
      collectedRevenue: number;
    };
    const currencies = new Map<string, Map<string, Bucket>>();
    const bucket = (currency: string, periodValue: unknown): Bucket => {
      const periodDate = this.date(periodValue, 'revenueTrends.period');
      const periodKey = periodDate.toISOString();
      let currencyBuckets = currencies.get(currency);
      if (!currencyBuckets) {
        currencyBuckets = new Map();
        currencies.set(currency, currencyBuckets);
      }
      let value = currencyBuckets.get(periodKey);
      if (!value) {
        value = {
          period: periodDate,
          dealsWon: 0,
          paymentsCount: 0,
          bookedRevenue: 0,
          collectedRevenue: 0,
        };
        currencyBuckets.set(periodKey, value);
      }
      return value;
    };
    for (const row of snapshot.data.booked) {
      const currency = this.currency(row.currency, 'revenueTrends.booked.currency');
      const value = bucket(currency, row.period);
      value.dealsWon = this.count(row.deals_won, 'revenueTrends.booked.dealsWon');
      value.bookedRevenue = this.number(
        row.booked_revenue,
        'revenueTrends.booked.bookedRevenue',
      );
    }
    for (const row of snapshot.data.collected) {
      const currency = this.currency(row.currency, 'revenueTrends.collected.currency');
      const value = bucket(currency, row.period);
      value.paymentsCount = this.count(
        row.payments_count,
        'revenueTrends.collected.paymentsCount',
      );
      value.collectedRevenue = this.number(
        row.collected_revenue,
        'revenueTrends.collected.collectedRevenue',
      );
    }
    return {
      asOf: snapshot.asOf,
      reportingTimezone: 'UTC',
      period: config.label,
      currencies: [...currencies.entries()]
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([currency, grouped]) => {
          let cumulativeBookedRevenue = 0;
          let cumulativeCollectedRevenue = 0;
          const data = [...grouped.values()]
            .sort((left, right) => left.period.getTime() - right.period.getTime())
            .map((value) => {
              cumulativeBookedRevenue += value.bookedRevenue;
              cumulativeCollectedRevenue += value.collectedRevenue;
              return {
                ...value,
                cumulativeBookedRevenue,
                cumulativeCollectedRevenue,
              };
            });
          const totalDeals = data.reduce((sum, value) => sum + value.dealsWon, 0);
          const totalPayments = data.reduce((sum, value) => sum + value.paymentsCount, 0);
          return {
            currency,
            data,
            summary: {
              totalBookedRevenue: cumulativeBookedRevenue,
              totalCollectedRevenue: cumulativeCollectedRevenue,
              totalDeals,
              totalPayments,
              averageBookedDealValue: totalDeals > 0
                ? cumulativeBookedRevenue / totalDeals
                : 0,
              averageCollectedPayment: totalPayments > 0
                ? cumulativeCollectedRevenue / totalPayments
                : 0,
              bookedGrowthRate: this.growthRate(data.map((value) => value.bookedRevenue)),
              collectedGrowthRate: this.growthRate(
                data.map((value) => value.collectedRevenue),
              ),
            },
          };
        }),
    };
  }

  async pipelineDealAge(
    organizationId: number,
    pipelineId?: number,
  ): Promise<PipelineDealAgeAnalytics> {
    if (
      pipelineId !== undefined
      && (!Number.isSafeInteger(pipelineId) || pipelineId < 1 || pipelineId > 2_147_483_647)
    ) {
      throw itemizeGraphqlError(
        'pipelineId must be a positive integer',
        'BAD_USER_INPUT',
        { field: 'pipelineId', reason: 'INVALID_PIPELINE_ID' },
      );
    }
    const snapshot = await this.analytics.pipelineDealAge(organizationId, pipelineId);
    if (!snapshot.data.pipeline) {
      return {
        asOf: snapshot.asOf,
        pipeline: null,
        stages: [],
        summary: {
          averageDaysToWin: 0,
          averageDaysToLose: 0,
          openDeals: 0,
          wonDeals: 0,
          lostDeals: 0,
          winRate: 0,
        },
      };
    }
    const ages = new Map<string, { count: number; days: number }>();
    for (const row of snapshot.data.stageAges) {
      const stageId = this.string(row.stage_id, 'pipelineDealAge.stageId');
      ages.set(stageId, {
        count: this.count(row.open_deal_count, `pipelineDealAge.${stageId}.openDealCount`),
        days: Math.round(this.number(
          row.average_open_deal_age_days,
          `pipelineDealAge.${stageId}.averageOpenDealAgeDays`,
        )),
      });
    }
    const values = new Map<string, Array<{ currency: string; amount: number }>>();
    for (const row of snapshot.data.stageValues) {
      const stageId = this.string(row.stage_id, 'pipelineDealAge.value.stageId');
      const stageValues = values.get(stageId) ?? [];
      stageValues.push({
        currency: this.currency(row.currency, `pipelineDealAge.${stageId}.currency`),
        amount: this.number(row.amount, `pipelineDealAge.${stageId}.amount`),
      });
      values.set(stageId, stageValues);
    }
    const metrics = snapshot.data.metrics;
    const wonDeals = this.count(metrics.won_count, 'pipelineDealAge.summary.wonDeals');
    const lostDeals = this.count(metrics.lost_count, 'pipelineDealAge.summary.lostDeals');
    return {
      asOf: snapshot.asOf,
      pipeline: {
        id: this.id(snapshot.data.pipeline.id, 'pipelineDealAge.pipeline.id'),
        name: this.string(snapshot.data.pipeline.name, 'pipelineDealAge.pipeline.name'),
      },
      stages: this.stages(snapshot.data.pipeline.stages).map((stage, stageOrder) => ({
        stageId: stage.id,
        stageName: stage.name,
        stageColor: stage.color,
        stageOrder,
        openDealCount: ages.get(stage.id)?.count ?? 0,
        averageOpenDealAgeDays: ages.get(stage.id)?.days ?? 0,
        openValueByCurrency: values.get(stage.id) ?? [],
      })),
      summary: {
        averageDaysToWin: Math.round(this.number(
          metrics.average_days_to_win,
          'pipelineDealAge.summary.averageDaysToWin',
        )),
        averageDaysToLose: Math.round(this.number(
          metrics.average_days_to_lose,
          'pipelineDealAge.summary.averageDaysToLose',
        )),
        openDeals: this.count(metrics.open_count, 'pipelineDealAge.summary.openDeals'),
        wonDeals,
        lostDeals,
        winRate: this.percentage(wonDeals, wonDeals + lostDeals),
      },
    };
  }

  async bookingAnalytics(organizationId: number): Promise<BookingAnalytics> {
    const snapshot = await this.analytics.bookingAnalytics(organizationId);
    const completed = this.count(snapshot.data.completed, 'bookingAnalytics.completed');
    const noShow = this.count(snapshot.data.no_show, 'bookingAnalytics.noShow');
    return {
      asOf: snapshot.asOf,
      total: this.count(snapshot.data.total, 'bookingAnalytics.total'),
      confirmed: this.count(snapshot.data.confirmed, 'bookingAnalytics.confirmed'),
      completed,
      cancelled: this.count(snapshot.data.cancelled, 'bookingAnalytics.cancelled'),
      noShow,
      createdThisMonth: this.count(
        snapshot.data.created_this_month,
        'bookingAnalytics.createdThisMonth',
      ),
      upcoming: this.count(snapshot.data.upcoming, 'bookingAnalytics.upcoming'),
      completionRate: this.percentage(completed, completed + noShow),
    };
  }

  async communicationStats(
    organizationId: number,
    period: CommunicationAnalyticsPeriod = CommunicationAnalyticsPeriod.DAYS_30,
  ): Promise<CommunicationStatsAnalytics> {
    const config = {
      [CommunicationAnalyticsPeriod.DAYS_7]: { label: '7days', interval: '7 days' },
      [CommunicationAnalyticsPeriod.DAYS_30]: { label: '30days', interval: '30 days' },
      [CommunicationAnalyticsPeriod.DAYS_90]: { label: '90days', interval: '90 days' },
    }[period];
    const snapshot = await this.analytics.communicationStats(organizationId, config.interval);
    const emailTotal = this.count(snapshot.data.email.total, 'communicationStats.email.total');
    const emailDelivered = this.count(
      snapshot.data.email.delivered,
      'communicationStats.email.delivered',
    );
    const emailOpened = this.count(
      snapshot.data.email.opened,
      'communicationStats.email.opened',
    );
    const emailClicked = this.count(
      snapshot.data.email.clicked,
      'communicationStats.email.clicked',
    );
    const smsOutbound = this.count(
      snapshot.data.sms.outbound,
      'communicationStats.sms.outbound',
    );
    const smsDelivered = this.count(
      snapshot.data.sms.delivered,
      'communicationStats.sms.delivered',
    );
    return {
      asOf: snapshot.asOf,
      period: config.label,
      email: {
        total: emailTotal,
        sent: this.count(snapshot.data.email.sent, 'communicationStats.email.sent'),
        delivered: emailDelivered,
        opened: emailOpened,
        clicked: emailClicked,
        bounced: this.count(snapshot.data.email.bounced, 'communicationStats.email.bounced'),
        failed: this.count(snapshot.data.email.failed, 'communicationStats.email.failed'),
        rates: {
          delivery: this.percentage(emailDelivered, emailTotal),
          open: this.percentage(emailOpened, emailDelivered),
          click: this.percentage(emailClicked, emailOpened),
        },
      },
      sms: {
        total: this.count(snapshot.data.sms.total, 'communicationStats.sms.total'),
        outbound: smsOutbound,
        inbound: this.count(snapshot.data.sms.inbound, 'communicationStats.sms.inbound'),
        sent: this.count(snapshot.data.sms.sent, 'communicationStats.sms.sent'),
        delivered: smsDelivered,
        failed: this.count(snapshot.data.sms.failed, 'communicationStats.sms.failed'),
        segments: this.count(snapshot.data.sms.total_segments, 'communicationStats.sms.segments'),
        rates: { delivery: this.percentage(smsDelivered, smsOutbound) },
      },
    };
  }

  async workflowPerformance(organizationId: number): Promise<WorkflowPerformanceAnalytics> {
    const snapshot = await this.analytics.workflowPerformance(organizationId);
    const workflows = snapshot.data.map((row) => {
      const total = this.count(row.total_enrollments, 'workflowPerformance.enrollments.total');
      const completed = this.count(row.completed, 'workflowPerformance.enrollments.completed');
      return {
        id: this.id(row.id, 'workflowPerformance.id'),
        name: this.string(row.name, 'workflowPerformance.name'),
        triggerType: this.string(row.trigger_type, 'workflowPerformance.triggerType'),
        isActive: row.is_active === true,
        enrollments: {
          total,
          completed,
          active: this.count(row.active, 'workflowPerformance.enrollments.active'),
          failed: this.count(row.failed, 'workflowPerformance.enrollments.failed'),
        },
        completionRate: this.percentage(completed, total),
        stats: this.record(row.stats),
      };
    });
    const totalEnrollments = workflows.reduce((sum, workflow) => sum + workflow.enrollments.total, 0);
    const completedEnrollments = workflows.reduce(
      (sum, workflow) => sum + workflow.enrollments.completed,
      0,
    );
    const activeEnrollments = workflows.reduce(
      (sum, workflow) => sum + workflow.enrollments.active,
      0,
    );
    const failedEnrollments = workflows.reduce(
      (sum, workflow) => sum + workflow.enrollments.failed,
      0,
    );
    return {
      asOf: snapshot.asOf,
      workflows,
      summary: {
        totalWorkflows: workflows.length,
        activeWorkflows: workflows.filter((workflow) => workflow.isActive).length,
        totalEnrollments,
        completedEnrollments,
        activeEnrollments,
        failedEnrollments,
        overallCompletionRate: this.percentage(completedEnrollments, totalEnrollments),
      },
    };
  }

  async reputationAnalytics(
    organizationId: number,
    days = 30,
  ): Promise<ReputationAnalytics> {
    if (!Number.isSafeInteger(days) || days < 1 || days > 365) {
      throw itemizeGraphqlError('days must be an integer from 1 to 365', 'BAD_USER_INPUT', {
        field: 'days',
        reason: 'INVALID_REPUTATION_ANALYTICS_PERIOD',
      });
    }
    const snapshot = await this.analytics.reputationAnalytics(organizationId, days);
    return {
      asOf: snapshot.asOf,
      reportingTimezone: 'UTC',
      overall: {
        totalReviews: this.count(snapshot.data.overall.total_reviews, 'reputation.overall.totalReviews'),
        averageRating: this.number(snapshot.data.overall.average_rating, 'reputation.overall.averageRating'),
        positiveReviews: this.count(snapshot.data.overall.positive_reviews, 'reputation.overall.positiveReviews'),
        negativeReviews: this.count(snapshot.data.overall.negative_reviews, 'reputation.overall.negativeReviews'),
        newReviews: this.count(snapshot.data.overall.new_reviews, 'reputation.overall.newReviews'),
        respondedReviews: this.count(snapshot.data.overall.responded_reviews, 'reputation.overall.respondedReviews'),
      },
      period: {
        days,
        reviewsCount: this.count(snapshot.data.period.reviews_count, 'reputation.period.reviewsCount'),
        averageRating: this.number(snapshot.data.period.average_rating, 'reputation.period.averageRating'),
      },
      ratingDistribution: snapshot.data.ratingDistribution.map((row) => ({
        rating: this.count(row.rating, 'reputation.ratingDistribution.rating'),
        count: this.count(row.count, 'reputation.ratingDistribution.count'),
      })),
      platformDistribution: snapshot.data.platformDistribution.map((row) => ({
        platform: this.string(row.platform, 'reputation.platformDistribution.platform'),
        count: this.count(row.count, 'reputation.platformDistribution.count'),
        averageRating: this.number(row.average_rating, 'reputation.platformDistribution.averageRating'),
      })),
      reviewsOverTime: snapshot.data.reviewsOverTime.map((row) => ({
        date: this.date(row.date, 'reputation.reviewsOverTime.date'),
        count: this.count(row.count, 'reputation.reviewsOverTime.count'),
        averageRating: this.number(row.average_rating, 'reputation.reviewsOverTime.averageRating'),
      })),
      requestStats: {
        totalSent: this.count(snapshot.data.requestStats.total_sent, 'reputation.requestStats.totalSent'),
        clicked: this.count(snapshot.data.requestStats.clicked, 'reputation.requestStats.clicked'),
        converted: this.count(snapshot.data.requestStats.converted, 'reputation.requestStats.converted'),
      },
    };
  }

  private funnel(snapshot: DashboardSnapshotRows): DashboardFunnelStage[] {
    const stages = this.stages(snapshot.dealsByStage[0]?.stages);
    const values = new Map<string, number>();
    for (const row of snapshot.dealsByStage) {
      if (typeof row.stage_id !== 'string') continue;
      values.set(
        row.stage_id,
        this.count(row.count, `deals.funnel.${row.stage_id}.dealCount`),
      );
    }
    return stages.map((stage) => ({
      stageId: stage.id,
      stageName: stage.name,
      stageColor: stage.color,
      dealCount: values.get(stage.id) ?? 0,
    }));
  }

  private stages(value: unknown): StageDefinition[] {
    if (!Array.isArray(value)) return [];
    return value.flatMap((stage) => {
      if (!stage || typeof stage !== 'object') return [];
      const candidate = stage as Record<string, unknown>;
      if (typeof candidate.id !== 'string' || candidate.id.length === 0) return [];
      return [{
        id: candidate.id,
        name: typeof candidate.name === 'string' && candidate.name
          ? candidate.name
          : candidate.id,
        color: typeof candidate.color === 'string' && candidate.color
          ? candidate.color
          : '#6B7280',
      }];
    });
  }

  private count(value: unknown, field: string): number {
    const parsed = Number(value ?? 0);
    if (!Number.isSafeInteger(parsed) || parsed < 0) {
      throw new Error(`Unsafe analytics count at ${field}`);
    }
    return parsed;
  }

  private id(value: unknown, field: string): number {
    const parsed = Number(value);
    if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > 2_147_483_647) {
      throw new Error(`Unsafe analytics identifier at ${field}`);
    }
    return parsed;
  }

  private number(value: unknown, field: string): number {
    const parsed = Number(value ?? 0);
    if (!Number.isFinite(parsed)) throw new Error(`Unsafe analytics number at ${field}`);
    return parsed;
  }

  private date(value: unknown, field: string): Date {
    const parsed = value instanceof Date ? value : new Date(String(value));
    if (Number.isNaN(parsed.getTime())) throw new Error(`Invalid analytics date at ${field}`);
    return parsed;
  }

  private string(value: unknown, field: string): string {
    if (typeof value !== 'string') throw new Error(`Invalid analytics string at ${field}`);
    return value;
  }

  private optionalString(value: unknown): string | null {
    return typeof value === 'string' && value.length > 0 ? value : null;
  }

  private currency(value: unknown, field: string): string {
    const currency = this.string(value, field).trim().toUpperCase();
    if (!/^[A-Z]{3}$/.test(currency)) throw new Error(`Invalid analytics currency at ${field}`);
    return currency;
  }

  private growthRate(values: number[]): number {
    if (values.length < 2) return 0;
    const previous = values[values.length - 2];
    const current = values[values.length - 1];
    return previous > 0 ? Math.round(((current - previous) / previous) * 100) : 0;
  }

  private percentage(numerator: number, denominator: number): number {
    return denominator > 0 ? Math.round((numerator / denominator) * 100) : 0;
  }

  private record(value: unknown): Record<string, unknown> {
    return value && typeof value === 'object' && !Array.isArray(value)
      ? value as Record<string, unknown>
      : {};
  }
}
