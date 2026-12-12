import React from 'react';
import type { Language } from '../types.ts';

interface FlagIconProps {
  lang: Language;
  className?: string;
}

/**
 * Full-bleed inline SVG national flag icons designed to fill 100% of their button
 * container edge-to-edge with zero inner padding/spacing, matching the header logo badge.
 */
export const FlagIcon: React.FC<FlagIconProps> = ({ lang, className = 'w-full h-full' }) => {
  if (lang === 'km') {
    // National Flag of Cambodia (Blue - Red - Blue with white Angkor Wat silhouette)
    return (
      <svg
        viewBox="0 0 36 24"
        preserveAspectRatio="none"
        aria-hidden="true"
        className={`${className} block shrink-0`}
      >
        <rect width="36" height="24" fill="#032EA1" />
        <rect y="6" width="36" height="12" fill="#E00025" />
        <g fill="#FFFFFF">
          <rect x="10.2" y="15.3" width="15.6" height="1.5" rx="0.2" />
          <rect x="11.4" y="13.5" width="13.2" height="1.9" />
          <rect x="12.8" y="11.5" width="10.4" height="2.1" />
          {/* Left tower */}
          <path d="M13 11.5 L14.3 8.5 L15.6 11.5 Z" />
          {/* Center main spire */}
          <path d="M16.1 11.5 L18 6.9 L19.9 11.5 Z" />
          {/* Right tower */}
          <path d="M20.4 11.5 L21.7 8.5 L23 11.5 Z" />
        </g>
      </svg>
    );
  }

  // National Flag of the United States (English)
  return (
    <svg
      viewBox="0 0 36 24"
      preserveAspectRatio="none"
      aria-hidden="true"
      className={`${className} block shrink-0`}
    >
      <rect width="36" height="24" fill="#FFFFFF" />
      <rect y="0" width="36" height="1.85" fill="#B22234" />
      <rect y="3.7" width="36" height="1.85" fill="#B22234" />
      <rect y="7.4" width="36" height="1.85" fill="#B22234" />
      <rect y="11.1" width="36" height="1.85" fill="#B22234" />
      <rect y="14.8" width="36" height="1.85" fill="#B22234" />
      <rect y="18.5" width="36" height="1.85" fill="#B22234" />
      <rect y="22.15" width="36" height="1.85" fill="#B22234" />
      <rect width="15.6" height="12.95" fill="#3C3B6E" />
      <g fill="#FFFFFF">
        <circle cx="2.6" cy="2.2" r="0.85" />
        <circle cx="6.0" cy="2.2" r="0.85" />
        <circle cx="9.4" cy="2.2" r="0.85" />
        <circle cx="12.8" cy="2.2" r="0.85" />
        <circle cx="4.3" cy="4.4" r="0.85" />
        <circle cx="7.7" cy="4.4" r="0.85" />
        <circle cx="11.1" cy="4.4" r="0.85" />
        <circle cx="2.6" cy="6.6" r="0.85" />
        <circle cx="6.0" cy="6.6" r="0.85" />
        <circle cx="9.4" cy="6.6" r="0.85" />
        <circle cx="12.8" cy="6.6" r="0.85" />
        <circle cx="4.3" cy="8.8" r="0.85" />
        <circle cx="7.7" cy="8.8" r="0.85" />
        <circle cx="11.1" cy="8.8" r="0.85" />
        <circle cx="2.6" cy="11.0" r="0.85" />
        <circle cx="6.0" cy="11.0" r="0.85" />
        <circle cx="9.4" cy="11.0" r="0.85" />
        <circle cx="12.8" cy="11.0" r="0.85" />
      </g>
    </svg>
  );
};

interface LanguageFlagSwitchProps {
  lang: Language;
  onSelect: (lang: Language) => void;
}

/**
 * Single full-size edge-to-edge national flag toggle button (w-8 h-6 rounded-lg,
 * zero padding or spacing, matching the header YouTube logo badge).
 * Clicking directly toggles between Khmer (Cambodia flag) and English (US flag).
 */
export const LanguageFlagSwitch: React.FC<LanguageFlagSwitchProps> = ({ lang, onSelect }) => {
  const nextLang: Language = lang === 'km' ? 'en' : 'km';
  return (
    <button
      type="button"
      onClick={() => onSelect(nextLang)}
      aria-label={lang === 'km' ? 'ភាសាខ្មែរ → English' : 'English → ភាសាខ្មែរ'}
      title={lang === 'km' ? 'ភាសាខ្មែរ → English' : 'English → ភាសាខ្មែរ'}
      className="w-8 h-6 p-0 m-0 border-0 rounded-lg overflow-hidden block shrink-0 shadow-xs hover:opacity-90 active:scale-95 transition-all cursor-pointer"
    >
      <FlagIcon lang={lang} className="w-full h-full block" />
    </button>
  );
};
