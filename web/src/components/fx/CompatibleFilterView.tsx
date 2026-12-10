import React from 'react';
import { FxIcon } from './Icons';

interface CompatibleFilterViewProps {
  title: string;
  subtitle?: string;
  hideTitle?: boolean;
  filterText: string;
  onFilterTextChange: (value: string) => void;
  placeholder?: string;
  extraRight?: React.ReactNode;
}

/**
 * Exact web counterpart of components/CompatibleFilterView.java (GemsFX FilterView
 * with single repaired text-search chip and clear-filter link, hiding chip row when empty).
 */
export function CompatibleFilterView({
  title,
  subtitle,
  hideTitle = false,
  filterText,
  onFilterTextChange,
  placeholder = 'Search...',
  extraRight,
}: CompatibleFilterViewProps) {
  const hasFilter = filterText.trim().length > 0;

  return (
    <div className="fx-filter-view">
      <div className="fx-filter-view-header">
        {!hideTitle && (
          <div>
            <h2 className="fx-table-header">{title}</h2>
            {subtitle && <p className="fx-table-subheader">{subtitle}</p>}
          </div>
        )}
        <div className="fx-filter-view-controls">
          {extraRight}
          <div className="fx-filter-search">
            <FxIcon.Search size={14} />
            <input
              type="text"
              value={filterText}
              onChange={(e) => onFilterTextChange(e.target.value)}
              placeholder={placeholder}
              aria-label={`Search ${title}`}
            />
            {hasFilter && (
              <button
                type="button"
                className="mfx-btn-subtle"
                aria-label="Clear search"
                onClick={() => onFilterTextChange('')}
                style={{ padding: 2 }}
              >
                <FxIcon.Close size={11} />
              </button>
            )}
          </div>
        </div>
      </div>

      {hasFilter && (
        <div className="fx-filter-chips">
          <span className="fx-chip">
            Text: &ldquo;{filterText.trim()}&rdquo;
            <button type="button" aria-label="Remove text filter" onClick={() => onFilterTextChange('')}>
              &times;
            </button>
          </span>
          <button type="button" className="fx-clear-filter-link" onClick={() => onFilterTextChange('')}>
            Clear Filter
          </button>
        </div>
      )}
    </div>
  );
}
