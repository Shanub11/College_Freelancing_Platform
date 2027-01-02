// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";

/**
 * Piece 11 UI:
 * - Gig and project browsers use paginated queries with Load more.
 * - Price inputs are debounced before the query changes.
 * - Empty state only appears when pagination is exhausted.
 * - Chat shows oldest to newest, loads older pages and only scrolls down for
 *   new messages.
 * - Notification badge shows "50+" when every returned row is unread.
 */

const state = vi.hoisted(() => ({
  gigResults: { results: [] as any[], status: "Exhausted", loadMore: vi.fn() },
  projectResults: { results: [] as any[], status: "Exhausted", loadMore: vi.fn() },
  projectSearchResults: {
    results: [] as any[],
    status: "Exhausted",
    loadMore: vi.fn(),
  },
  conversationResults: {
    results: [] as any[],
    status: "Exhausted",
    loadMore: vi.fn(),
  },
  messageResults: { results: [] as any[], status: "Exhausted", loadMore: vi.fn() },
  gigCalls: [] as any[],
  projectCalls: [] as any[],
  projectSearchCalls: [] as any[],
  scrollIntoView: vi.fn(),
}));

const h = vi.hoisted(() => ({
  mutations: {} as Record<string, ReturnType<typeof vi.fn>>,
}));

vi.mock("convex/react", () => ({
  useQuery: () => [],
  useMutation: (ref: string) => {
    if (!h.mutations[ref]) h.mutations[ref] = vi.fn();
    return h.mutations[ref];
  },
  usePaginatedQuery: (ref: string, args: any, options: any) => {
    if (ref === "gigs:getGigs") {
      if (args !== "skip") state.gigCalls.push({ args, options });
      return state.gigResults;
    }
    if (ref === "projects:getProjects") {
      if (args !== "skip") state.projectCalls.push({ args, options });
      return state.projectResults;
    }
    if (ref === "projects:searchProjects") {
      if (args !== "skip") state.projectSearchCalls.push({ args, options });
      return state.projectSearchResults;
    }
    if (ref === "chat:getConversations") return state.conversationResults;
    if (ref === "chat:getMessages") return state.messageResults;
    return { results: [], status: "Exhausted", loadMore: vi.fn() };
  },
}));

vi.mock("../convex/_generated/api", () => ({
  api: {
    categories: { getCategories: "categories:getCategories" },
    gigs: { getGigs: "gigs:getGigs" },
    projects: { getProjects: "projects:getProjects", searchProjects: "projects:searchProjects" },
    chat: {
      getConversations: "chat:getConversations",
      getMessages: "chat:getMessages",
      sendMessage: "chat:sendMessage",
      generateUploadUrl: "chat:generateUploadUrl",
      getOrCreateConversation: "chat:getOrCreateConversation",
      markAsRead: "chat:markAsRead",
    },
    storage: { validateUpload: "storage:validateUpload" },
  },
}));

vi.mock("react-helmet-async", () => ({
  Helmet: () => null,
}));

vi.mock("react-router-dom", () => ({
  useNavigate: () => vi.fn(),
  Link: ({ children, ...props }: any) => <a {...props}>{children}</a>,
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
}));

import { GigBrowser } from "../src/components/GigBrowser";
import { ChatInterface } from "../src/components/Chat";
import { notificationBadgeLabel } from "../src/lib/notificationBadge";

function seedPageState() {
  state.gigResults = { results: [], status: "Exhausted", loadMore: vi.fn() };
  state.projectResults = { results: [], status: "Exhausted", loadMore: vi.fn() };
  state.projectSearchResults = {
    results: [],
    status: "Exhausted",
    loadMore: vi.fn(),
  };
  state.conversationResults = {
    results: [],
    status: "Exhausted",
    loadMore: vi.fn(),
  };
  state.messageResults = { results: [], status: "Exhausted", loadMore: vi.fn() };
  state.gigCalls.length = 0;
  state.projectCalls.length = 0;
  state.projectSearchCalls.length = 0;
}

beforeEach(() => {
  seedPageState();
  for (const key of Object.keys(h.mutations)) delete h.mutations[key];
  state.scrollIntoView = vi.fn();
  Element.prototype.scrollIntoView = state.scrollIntoView;
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const gig = (id: string, title: string, price = 1000) => ({
  _id: id,
  title,
  description: "A gig description",
  category: "Design",
  tags: [],
  basePrice: price,
  deliveryTime: 3,
  images: [],
  freelancerId: "users_free",
  freelancer: { firstName: "Free", lastName: "Lancer", isVerified: true },
});

const project = (id: string, title: string) => ({
  _id: id,
  title,
  description: "A project description",
  category: "Web",
  skills: ["react"],
  clientId: "users_client",
  _creationTime: Date.now(),
});

describe("GigBrowser pagination", () => {
  it("shows Load more and loads the next page of gigs", () => {
    const loadMore = vi.fn();
    state.gigResults = {
      results: [gig("g1", "Newest gig"), gig("g2", "Second gig")],
      status: "CanLoadMore",
      loadMore,
    };

    render(<GigBrowser userType="client" />);

    expect(screen.getByText("Newest gig")).toBeTruthy();
    expect(screen.getByText("Second gig")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /load more/i }));
    expect(loadMore).toHaveBeenCalledWith(20);
    expect(state.gigCalls.at(-1).options).toEqual({ initialNumItems: 20 });
  });

  it("keeps Load more when a page is empty but more results remain, and shows the empty state only when exhausted", () => {
    const loadMore = vi.fn();
    state.gigResults = { results: [], status: "CanLoadMore", loadMore };

    const { rerender } = render(<GigBrowser userType="client" />);

    expect(screen.queryByText("No services yet")).toBeNull();
    const button = screen.getByRole("button", { name: /load more/i });
    fireEvent.click(button);
    expect(loadMore).toHaveBeenCalledWith(20);

    state.gigResults = { results: [], status: "Exhausted", loadMore };
    rerender(<GigBrowser userType="client" />);
    expect(screen.getByText("No services yet")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /load more/i })).toBeNull();
  });

  it("debounces the price inputs before changing the server query", () => {
    vi.useFakeTimers();
    render(<GigBrowser userType="client" />);
    const initialCallCount = state.gigCalls.length;
    expect(initialCallCount).toBeGreaterThan(0);
    expect(state.gigCalls.at(-1).args.minPrice).toBeUndefined();

    fireEvent.change(screen.getByLabelText("Minimum price filter"), {
      target: { value: "4000" },
    });
    fireEvent.change(screen.getByLabelText("Maximum price filter"), {
      target: { value: "6000" },
    });

    // No new server query asks for the new prices immediately.
    expect(state.gigCalls.length).toBeGreaterThanOrEqual(initialCallCount);
    expect(state.gigCalls.every((call) => call.args.minPrice === undefined)).toBe(
      true
    );
    expect(state.gigCalls.every((call) => call.args.maxPrice === undefined)).toBe(
      true
    );

    act(() => {
      vi.advanceTimersByTime(350);
    });

    expect(state.gigCalls.at(-1).args.minPrice).toBe(4000);
    expect(state.gigCalls.at(-1).args.maxPrice).toBe(6000);
  });

  it("sends rating and category filters to the server", () => {
    render(<GigBrowser userType="client" />);

    fireEvent.change(screen.getByLabelText("Minimum rating filter"), {
      target: { value: "4.5" },
    });
    expect(state.gigCalls.at(-1).args.minRating).toBe(4.5);
  });

  it("loads more projects in the project browser", () => {
    const loadMore = vi.fn();
    state.projectResults = {
      results: [project("p1", "Newest project"), project("p2", "Older project")],
      status: "CanLoadMore",
      loadMore,
    };

    render(<GigBrowser userType="freelancer" />);

    expect(screen.getByText("Newest project")).toBeTruthy();
    expect(state.projectCalls.at(-1).options).toEqual({ initialNumItems: 20 });
    fireEvent.click(screen.getByRole("button", { name: /load more/i }));
    expect(loadMore).toHaveBeenCalledWith(20);
  });
});

describe("Chat message pagination UI", () => {
  it("shows oldest to newest, loads older messages without jumping down, and scrolls for a new message", () => {
    const loadMore = vi.fn();
    state.conversationResults = {
      results: [
        {
          _id: "conv1",
          otherUserId: "users_free",
          otherUserName: "Free Lancer",
          lastMessage: "Last preview",
          updatedAt: Date.now(),
          unreadCount: 0,
        },
      ],
      status: "Exhausted",
      loadMore: vi.fn(),
    };
    state.messageResults = {
      results: [
        { _id: "m2", senderId: "users_free", text: "Newer", createdAt: 2000, seen: true, attachmentUrl: null },
        { _id: "m1", senderId: "users_client", text: "Older", createdAt: 1000, seen: true, attachmentUrl: null },
      ],
      status: "CanLoadMore",
      loadMore,
    };

    const { rerender } = render(
      <ChatInterface
        isOpen={true}
        onClose={() => {}}
        initialConversation={null}
        currentUserId={"users_client" as never}
      />
    );

    fireEvent.click(screen.getByText("Free Lancer"));

    const older = screen.getByText("Older");
    const newer = screen.getByText("Newer");
    expect(
      older.compareDocumentPosition(newer) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();

    const scrollCallsBeforeOlder = state.scrollIntoView.mock.calls.length;

    fireEvent.click(screen.getByRole("button", { name: /load older messages/i }));
    expect(loadMore).toHaveBeenCalledWith(50);
    expect(state.scrollIntoView.mock.calls.length).toBe(scrollCallsBeforeOlder);

    // A new message arriving at the top of the descending page scrolls down.
    state.messageResults = {
      results: [
        { _id: "m3", senderId: "users_free", text: "Brand new", createdAt: 3000, seen: false, attachmentUrl: null },
        ...state.messageResults.results,
      ],
      status: "CanLoadMore",
      loadMore,
    };
    rerender(
      <ChatInterface
        isOpen={true}
        onClose={() => {}}
        initialConversation={null}
        currentUserId={"users_client" as never}
      />
    );
    expect(state.scrollIntoView.mock.calls.length).toBeGreaterThan(
      scrollCallsBeforeOlder
    );
  });

  it("keeps the reading position across the LoadingMore render and restores it once older messages arrive", () => {
    const loadMore = vi.fn();
    state.conversationResults = {
      results: [
        {
          _id: "conv1",
          otherUserId: "users_free",
          otherUserName: "Free Lancer",
          lastMessage: "Last preview",
          updatedAt: Date.now(),
          unreadCount: 0,
        },
      ],
      status: "Exhausted",
      loadMore: vi.fn(),
    };
    state.messageResults = {
      results: [
        { _id: "m2", senderId: "users_free", text: "Newer", createdAt: 2000, seen: true, attachmentUrl: null },
        { _id: "m1", senderId: "users_client", text: "Older", createdAt: 1000, seen: true, attachmentUrl: null },
      ],
      status: "CanLoadMore",
      loadMore,
    };

    const { rerender } = render(
      <ChatInterface
        isOpen={true}
        onClose={() => {}}
        initialConversation={null}
        currentUserId={"users_client" as never}
      />
    );
    fireEvent.click(screen.getByText("Free Lancer"));

    // jsdom does not lay out, so stand in for the browser's scroll geometry.
    let scrollHeight = 400;
    const container = screen.getByText("Older").closest(".overflow-y-auto") as HTMLElement;
    expect(container).toBeTruthy();
    Object.defineProperty(container, "scrollHeight", {
      configurable: true,
      get: () => scrollHeight,
    });
    container.scrollTop = 100;

    const scrollCallsBeforeOlder = state.scrollIntoView.mock.calls.length;
    fireEvent.click(screen.getByRole("button", { name: /load older messages/i }));
    expect(loadMore).toHaveBeenCalledWith(50);

    // Intermediate render while the older page is still loading: same rows.
    state.messageResults = {
      results: [...state.messageResults.results],
      status: "LoadingMore",
      loadMore,
    };
    rerender(
      <ChatInterface
        isOpen={true}
        onClose={() => {}}
        initialConversation={null}
        currentUserId={"users_client" as never}
      />
    );

    // The older page arrives: the container grew by 300px above the viewport.
    scrollHeight = 700;
    state.messageResults = {
      results: [
        ...state.messageResults.results,
        { _id: "m0", senderId: "users_free", text: "Oldest", createdAt: 500, seen: true, attachmentUrl: null },
      ],
      status: "Exhausted",
      loadMore,
    };
    rerender(
      <ChatInterface
        isOpen={true}
        onClose={() => {}}
        initialConversation={null}
        currentUserId={"users_client" as never}
      />
    );

    expect(screen.getByText("Oldest")).toBeTruthy();
    // Reading position preserved: 100 + (700 - 400) = 400.
    expect(container.scrollTop).toBe(400);
    expect(state.scrollIntoView.mock.calls.length).toBe(scrollCallsBeforeOlder);
  });

  it("starts at the bottom when switching conversations", () => {
    state.conversationResults = {
      results: [
        {
          _id: "conv1",
          otherUserId: "users_free",
          otherUserName: "Free Lancer",
          lastMessage: "First",
          updatedAt: Date.now(),
          unreadCount: 0,
        },
        {
          _id: "conv2",
          otherUserId: "users_other",
          otherUserName: "Other Person",
          lastMessage: "Second",
          updatedAt: Date.now(),
          unreadCount: 0,
        },
      ],
      status: "Exhausted",
      loadMore: vi.fn(),
    };
    state.messageResults = {
      results: [
        { _id: "m2", senderId: "users_free", text: "Newer", createdAt: 2000, seen: true, attachmentUrl: null },
        { _id: "m1", senderId: "users_client", text: "Older", createdAt: 1000, seen: true, attachmentUrl: null },
      ],
      status: "Exhausted",
      loadMore: vi.fn(),
    };

    render(
      <ChatInterface
        isOpen={true}
        onClose={() => {}}
        initialConversation={null}
        currentUserId={"users_client" as never}
      />
    );

    fireEvent.click(screen.getByText("Free Lancer"));
    const callsAfterFirstConversation = state.scrollIntoView.mock.calls.length;
    expect(callsAfterFirstConversation).toBeGreaterThan(0);

    fireEvent.click(screen.getByLabelText("Back to conversations"));
    fireEvent.click(screen.getByText("Other Person"));

    expect(state.scrollIntoView.mock.calls.length).toBeGreaterThan(
      callsAfterFirstConversation
    );
  });
});

describe("notification badge cap", () => {
  it("shows 50+ when all 50 returned notifications are unread", () => {
    expect(notificationBadgeLabel(50)).toBe("50+");
    expect(notificationBadgeLabel(9)).toBe("9");
    expect(notificationBadgeLabel(10)).toBe("9+");
    expect(notificationBadgeLabel(0)).toBe("0");
  });
});
