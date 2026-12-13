import {MonthReport} from './report';

export function reportCard(title: string, data: MonthReport, month: string,
    money: (v: number) => string, t: (key: string, values?: Record<string, string | number>) => string) {
    const {report: r, comfort, saving} = data;
    const delta = (n: number) => n === 0 ? t('same') : t(n > 0 ? 'lower' : 'higher', {value: money(Math.abs(n))});
    const rows = r.parts.map(p => ({label: t(p.role), value: p.saving !== null ? delta(p.saving) : p.recorded === null ? '—' : money(p.recorded)}));
    const scale = Math.max(r.observed, r.before ?? 0);
    const bar = (label: string, amount: number) => ({
        label: t(label), value: money(amount),
        width: scale > 0 && r.observed >= 0 ? 100 * amount / scale : null,
    });
    return {
        title, month, scope: rows.map(row => row.label).join(' + '),
        hero: saving ? delta(saving.value) : t(r.state, {count: data.activeDays, min: r.minimum}),
        estimate: saving ? t('estimate') : undefined,
        coverage: data.days.length ? t('coverage', {count: r.compared, total: data.days.length}) : undefined,
        partial: data.days.length && r.completeDays < (r.elapsedDays ?? data.days.length) ? t('partial') : undefined,
        rates: !saving && r.paidRate !== null && r.averageRate !== null
            ? t('rates', {paid: money(r.paidRate), average: money(r.averageRate)}) : undefined,
        bars: r.before === null ? [] : [bar('prior', r.before), bar('actual', r.observed)],
        rows: rows.length > 1 && data.days.length ? rows : [],
        recorded: data.days.length ? t('recorded', {value: money(r.recorded)}) : undefined,
        comfort: comfort.share === null ? undefined : t('comfort', {percent: Math.round(100 * comfort.share), count: comfort.days}),
        how: t('how'), notes: [...r.parts.map(p => t(p.role + '_method', {count: p.baselineDays})), t('rules')],
    };
}
