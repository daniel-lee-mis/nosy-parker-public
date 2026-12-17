'use client';

import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { LanguageSwitcher, useI18n } from '../i18n';
import releases from '../../lib/releases.json';

const locales = { ko: 'ko-KR', en: 'en-US', zh: 'zh-CN' };

export default function UpdatesPage() {
  const { t, language } = useI18n();
  const dateFormat = new Intl.DateTimeFormat(locales[language], {
    year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC',
  });

  return <main className="main-container updates-page">
    <nav className="updates-navigation">
      <Link className="text-link" href="/">
        <ArrowLeft size={16} aria-hidden="true" />{t('작업실로 돌아가기')}
      </Link>
      <LanguageSwitcher />
    </nav>
    <div className="page-heading"><h1>{t('업데이트 현황')}</h1></div>
    <ol className="release-history">
      {releases.map(({ version, date, entries }) => <li className="release" key={version}>
        <header className="release-meta">
          <h2>v{version}</h2>
          <time dateTime={date}>{dateFormat.format(new Date(date))}</time>
        </header>
        <ul className="release-items">
          {entries.map(({ id, copy }) => <li key={id}>
            <h3>{copy[language][0]}</h3>
            <p>{copy[language][1]}</p>
          </li>)}
        </ul>
      </li>)}
    </ol>
  </main>;
}
