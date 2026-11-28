"use client";

import { Children, isValidElement, useState } from "react";

import { ArrowIcon } from "@/components/icons";
import { secondaryButton } from "@/components/ui";

/** Items per "See more" on a phone, where the list is one column. */
const PHONE_STEP = 10;
/** Items per "See more" from `md` up, where the list is two columns. */
const WIDE_STEP = 20;

/**
 * A long list shown a page at a time, with a "See more" button under it: 10
 * more on a phone, 20 on a wider screen.
 *
 * The server cannot know the screen width, so both cuts are made in CSS: an
 * item past the phone cut is hidden below `md`, and one past the wide cut is
 * hidden everywhere. The first paint is already right, and nothing jumps when
 * the page hydrates. Hidden items are `display: none`, so their buttons cannot
 * be tabbed to.
 */
export function ShowMoreList({
  children,
  className,
}: {
  /** One child per item; each is wrapped in its own `<li>`. */
  children: React.ReactNode;
  /** Classes for the `<ul>`, e.g. its grid. */
  className?: string;
}) {
  const [pages, setPages] = useState(1);
  const items = Children.toArray(children);
  const total = items.length;
  const phoneShown = Math.min(total, pages * PHONE_STEP);
  const wideShown = Math.min(total, pages * WIDE_STEP);

  function visibility(index: number): string {
    if (index < phoneShown) return "";
    if (index < wideShown) return "hidden md:block";
    return "hidden";
  }

  // The wide cut is never behind the phone cut, so once the phone has seen
  // everything, so has a wide screen.
  const moreOnPhone = phoneShown < total;
  const moreOnWide = wideShown < total;

  return (
    <>
      <ul className={className}>
        {items.map((item, index) => (
          <li key={isValidElement(item) ? item.key : index} className={visibility(index)}>
            {item}
          </li>
        ))}
      </ul>

      {moreOnPhone && (
        <div className={`flex flex-col items-center gap-2 ${moreOnWide ? "" : "md:hidden"}`}>
          <button
            type="button"
            onClick={() => setPages((count) => count + 1)}
            className={`${secondaryButton} w-full sm:w-auto`}
          >
            See more
            <ArrowIcon direction="down" className="h-4 w-4" />
          </button>
          <p className="text-xs text-ink-muted">
            Showing <span className="md:hidden">{phoneShown}</span>
            <span className="hidden md:inline">{wideShown}</span> of {total}
          </p>
        </div>
      )}
    </>
  );
}
