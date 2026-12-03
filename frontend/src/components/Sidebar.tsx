import { useState } from 'react';
import { AlertTriangle, ChevronDown, Clock, LogOut, Send, Star, UserCheck } from 'lucide-react';
import type { StatusCounts, User } from '../types';

export type NavTab = 'scheduled' | 'sent' | 'failed' | 'starred';

interface SidebarProps {
  user: User;
  activeTab: NavTab;
  counts: StatusCounts;
  onSelectTab: (tab: NavTab) => void;
  onOpenCompose: () => void;
  onSwitchIdentity: (name: string, email: string) => void;
  onLogout: () => void;
}

const DEMO_IDENTITIES = [
  { name: 'Oliver Brown', email: 'oliver.brown@domain.io' },
  { name: 'Sophia Chen', email: 'sophia.chen@outboxlabs.io' },
];

export function Sidebar({
  user,
  activeTab,
  counts,
  onSelectTab,
  onOpenCompose,
  onSwitchIdentity,
  onLogout,
}: SidebarProps) {
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);

  const initials = user.name
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0].toUpperCase())
    .join('');

  const navItems: Array<{
    id: NavTab;
    label: string;
    count: number;
    icon: typeof Clock;
  }> = [
    { id: 'scheduled', label: 'Scheduled', count: counts.scheduled, icon: Clock },
    { id: 'sent', label: 'Sent', count: counts.sent, icon: Send },
    { id: 'failed', label: 'Failed / Retrying', count: counts.failed, icon: AlertTriangle },
    { id: 'starred', label: 'Starred', count: counts.starred, icon: Star },
  ];

  return (
    <aside className="w-full md:w-[252px] shrink-0 border-b md:border-b-0 md:border-r border-slate-200 bg-[#FAFAFB] flex flex-col justify-between p-4">
      <div>
        {/* Brand Header */}
        <div className="flex items-center justify-between px-1 mb-4">
          <div className="flex items-center gap-2">
            <span className="inline-flex items-center justify-center px-2 py-0.5 rounded bg-slate-900 text-white font-black tracking-tight text-base leading-tight">
              ONB
            </span>
            <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Outbox Labs
            </span>
          </div>
        </div>

        {/* User Profile Card / Switcher */}
        <div className="relative mb-4">
          <button
            type="button"
            onClick={() => setProfileMenuOpen((v) => !v)}
            aria-expanded={profileMenuOpen}
            className="w-full flex items-center gap-2.5 rounded-xl bg-white border border-slate-200 px-3 py-2.5 text-left hover:border-slate-300 transition-colors cursor-pointer"
          >
            {user.avatarUrl ? (
              <img
                src={user.avatarUrl}
                alt={user.name}
                referrerPolicy="no-referrer"
                className="w-8 h-8 rounded-full object-cover shrink-0 border border-slate-200"
              />
            ) : (
              <div className="w-8 h-8 rounded-full bg-emerald-100 text-emerald-800 font-semibold text-xs flex items-center justify-center shrink-0">
                {initials || 'OB'}
              </div>
            )}
            <div className="min-w-0 flex-1">
              <div className="text-xs font-semibold text-slate-900 truncate">{user.name}</div>
              <div className="text-[11px] text-slate-500 truncate">{user.email}</div>
            </div>
            <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
          </button>

          {profileMenuOpen && (
            <div className="absolute left-0 right-0 mt-1.5 z-20 rounded-xl bg-white border border-slate-200 shadow-lg py-1.5">
              <div className="px-3 py-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                Sender Profiles
              </div>
              {DEMO_IDENTITIES.map((identity) => (
                <button
                  key={identity.email}
                  type="button"
                  onClick={() => {
                    onSwitchIdentity(identity.name, identity.email);
                    setProfileMenuOpen(false);
                  }}
                  className="w-full flex items-center gap-2 px-3 py-2 text-left text-xs hover:bg-slate-50 cursor-pointer"
                >
                  <UserCheck className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                  <div className="min-w-0">
                    <div className="font-medium text-slate-800 truncate">{identity.name}</div>
                    <div className="text-[11px] text-slate-400 truncate">{identity.email}</div>
                  </div>
                </button>
              ))}
              <div className="my-1 border-t border-slate-100" />
              <button
                type="button"
                onClick={() => {
                  setProfileMenuOpen(false);
                  onLogout();
                }}
                className="w-full flex items-center gap-2 px-3 py-2 text-left text-xs text-red-600 hover:bg-red-50 cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>Sign out</span>
              </button>
            </div>
          )}
        </div>

        {/* Compose CTA */}
        <button
          type="button"
          onClick={onOpenCompose}
          className="w-full rounded-full border-2 border-[#00A651] bg-white hover:bg-[#00A651] text-[#00A651] hover:text-white font-semibold text-sm py-2 px-4 transition-colors cursor-pointer mb-6"
        >
          Compose
        </button>

        {/* CORE Navigation */}
        <div>
          <div className="px-2 mb-2 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            CORE
          </div>
          <nav aria-label="Core mailbox views" className="space-y-1">
            {navItems.map((item) => {
              const Icon = item.icon;
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onSelectTab(item.id)}
                  aria-current={isActive ? 'page' : undefined}
                  className={`w-full flex items-center justify-between rounded-lg px-3 py-2 text-sm transition-colors cursor-pointer ${
                    isActive
                      ? 'bg-[#E9F7EF] text-slate-900 font-semibold'
                      : 'text-slate-600 hover:bg-slate-100 font-medium'
                  }`}
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    <Icon
                      className={`w-4 h-4 shrink-0 ${
                        isActive ? 'text-[#00A651]' : 'text-slate-400'
                      }`}
                    />
                    <span className="truncate">{item.label}</span>
                  </span>
                  <span
                    className={`text-xs tabular-nums px-1.5 py-0.5 rounded-full ${
                      isActive
                        ? 'text-emerald-800 bg-emerald-100/80 font-semibold'
                        : 'text-slate-500'
                    }`}
                  >
                    {item.count}
                  </span>
                </button>
              );
            })}
          </nav>
        </div>
      </div>

      {/* Footer status note */}
      <div className="hidden md:block pt-4 mt-4 border-t border-slate-200/80 px-2">
        <div className="flex items-center gap-2 text-[11px] text-slate-500">
          <span className="w-2 h-2 rounded-full bg-[#00A651]" aria-hidden="true" />
          <span>BullMQ + Redis AOF · Ethereal SMTP</span>
        </div>
      </div>
    </aside>
  );
}
