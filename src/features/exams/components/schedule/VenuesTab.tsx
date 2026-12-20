import { useTranslation } from "react-i18next";
import { Loader2, Plus } from "lucide-react";
import { fieldInput } from "../../../academics-shared/FeatureModalShell";
import type { Venue } from "./types";

type Props = {
  venues: Venue[];
  selectedVenueIds: string[];
  toggleVenue: (venueId: string, selected: boolean) => void;
  canManageVenues: boolean;
  venueName: string;
  setVenueName: (value: string) => void;
  venueCapacity: string;
  setVenueCapacity: (value: string) => void;
  venueSaving: boolean;
  createVenue: () => void;
};

export function VenuesTab({
  venues,
  selectedVenueIds,
  toggleVenue,
  canManageVenues,
  venueName,
  setVenueName,
  venueCapacity,
  setVenueCapacity,
  venueSaving,
  createVenue,
}: Props) {
  const { t } = useTranslation(["pages", "common"]);

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 space-y-4">
      <div>
        <h3 className="text-sm font-extrabold text-slate-900">
          {t("exams.schedule.venues.title", { defaultValue: "Exam venues" })}
        </h3>
        <p className="text-xs text-slate-500 mt-1">
          {t("exams.schedule.venues.hint", {
            defaultValue: "Choose one or more rooms. Capacity is checked against the class roster.",
          })}
        </p>
      </div>
      {venues.length ? (
        <div className="grid sm:grid-cols-2 gap-2">
          {venues.map((venue) => (
            <label
              key={venue.id}
              className={`flex items-center justify-between gap-3 rounded-xl border p-3 cursor-pointer transition-colors ${
                selectedVenueIds.includes(venue.id)
                  ? "border-indigo-300 bg-indigo-50"
                  : "border-slate-200 bg-slate-50 hover:bg-white"
              }`}
            >
              <span className="flex items-center gap-2 min-w-0">
                <input
                  type="checkbox"
                  checked={selectedVenueIds.includes(venue.id)}
                  onChange={(event) => toggleVenue(venue.id, event.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-indigo-600"
                />
                <span className="truncate text-sm font-bold text-slate-800">{venue.name}</span>
              </span>
              <span className="shrink-0 text-xs font-semibold text-slate-500">
                {t("exams.schedule.venues.capacity", {
                  defaultValue: "Capacity {{count}}",
                  count: venue.capacity,
                })}
              </span>
            </label>
          ))}
        </div>
      ) : (
        <p className="text-sm text-slate-500">
          {t("exams.schedule.venues.empty", {
            defaultValue: canManageVenues
              ? "No active venues yet. Add one below."
              : "No active venues are configured. Contact a school administrator.",
          })}
        </p>
      )}
      {canManageVenues ? (
        <div className="grid sm:grid-cols-[1fr_130px_auto] gap-2 border-t border-slate-100 pt-4">
          <input
            value={venueName}
            onChange={(event) => setVenueName(event.target.value)}
            placeholder={t("exams.schedule.venues.name", { defaultValue: "Venue name" })}
            aria-label={t("exams.schedule.venues.name", { defaultValue: "Venue name" })}
            className={fieldInput}
          />
          <input
            type="number"
            min="1"
            max="10000"
            value={venueCapacity}
            onChange={(event) => setVenueCapacity(event.target.value)}
            aria-label={t("exams.schedule.venues.capacity", { defaultValue: "Capacity" })}
            className={fieldInput}
          />
          <button
            type="button"
            onClick={createVenue}
            disabled={venueSaving}
            className="inline-flex items-center justify-center gap-2 rounded-xl bg-slate-900 px-4 py-2.5 text-sm font-bold text-white hover:bg-slate-800 disabled:opacity-50"
          >
            {venueSaving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
            {t("exams.schedule.venues.add", { defaultValue: "Add venue" })}
          </button>
        </div>
      ) : null}
    </section>
  );
}
