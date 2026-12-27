// Product knowledge for the GleeWorld assistant (including white-label workspaces).
// Source of truth for destinations: src/lib/navigation/navCatalog.ts. The coverage
// test requires an entry for every catalog key. Descriptions are curated from
// the corresponding route and user-facing manual, not external training data.
export interface ProductFeature {
  label: string;
  route: string;
  description: string;
  access?: string;
}

export const PRODUCT_FEATURES: Readonly<Record<string, ProductFeature>> = {
  "home": {
    "label": "Command Center",
    "route": "/dashboard",
    "description": "Signed-in dashboard / home; date card, shortcuts and personalized My World tools."
  },
  "public-site": {
    "label": "Public Site",
    "route": "/",
    "description": "The current workspace's public website, not its editor; visitors see published pages and content."
  },
  "messages": {
    "label": "Messages",
    "route": "/dashboard/messenger",
    "description": "Messenger, chat, DMs and group conversations; use only authorized conversations."
  },
  "calendar": {
    "label": "Calendar",
    "route": "/dashboard/calendar",
    "description": "Schedule, rehearsals, classes, events and check-in; open the calendar or look up actual events. Directors can create events using title, times, location and recurrence."
  },
  "notes": {
    "label": "Notes",
    "route": "/planner",
    "description": "Private planner, notes, tasks and to-dos. Create notes and tasks using their existing actions; for a particular note use its actual ID."
  },
  "documents": {
    "label": "Documents",
    "route": "/dashboard/documents",
    "description": "Workspace document collection and editor; open Documents to find or edit documents available to the current user."
  },
  "bible": {
    "label": "The Bible",
    "route": "/bible",
    "description": "Bible reader; find passages, highlights, annotations and notes. Prayer and daily readings are related but separate surfaces."
  },
  "concierge": {
    "label": "Concierge",
    "route": "/dashboard/concierge",
    "description": "Search and practical assistance for travel, local places, shopping and other research; use verified search results rather than guess."
  },
  "music-library": {
    "label": "Music Library",
    "route": "/dashboard/music-library",
    "description": "the Library, sheet music, scores; browse Scores, filter by scope and search title, composer or voicing. Open a matched score in Viewer; share only with allowed recipients."
  },
  "music": {
    "label": "Viewer",
    "route": "/dashboard/viewer",
    "description": "Viewer, music viewer, score reader; read PDF scores, annotate and turn pages. For a specific score search the Music Library first, then open that score."
  },
  "sight": {
    "label": "Reading Music",
    "route": "/dashboard/reading-music",
    "description": "Reading Music / literacy fundamentals; guided reading and levels. Do not confuse this route with Sight Reading Studio, the melodic/rhythmic practice surface."
  },
  "part-tracks": {
    "label": "Part Tracks",
    "route": "/dashboard/part-tracks",
    "description": "practice tracks, rehearsal tracks, voice parts. New Project > select a library score > title and voicing; arm a part's microphone in the project, record, stop, and use the practice player."
  },
  "media-library": {
    "label": "Media Library",
    "route": "/dashboard/media-library",
    "description": "Media, images, uploaded audio/video and PDF collections; choose folders and filter by file type."
  },
  "soundcloud": {
    "label": "Yo Player",
    "route": "/dashboard/player",
    "description": "Yo Player, Jukebox, music player; the workspace's own tracks and playlists. This is not the old SoundCloud widget or the external Apple Music catalog."
  },
  "music-store": {
    "label": "Music Store",
    "route": "/store",
    "description": "Buyer-facing sheet music marketplace; browse partner scores and purchase through the store."
  },
  "librarian": {
    "label": "Librarian",
    "route": "/dashboard/librarian",
    "description": "Manage and organize the score catalog and sharing. Requires librarian access; do not disclose unshared scores.",
    "access": "librarian permission required"
  },
  "partner-portal": {
    "label": "Partner Portal",
    "route": "/partner",
    "description": "Partner's score listing, profile and upload workspace. Requires partner access; different from Music Store.",
    "access": "partner permission required"
  },
  "academy": {
    "label": "Academy",
    "route": "/dashboard/academy",
    "description": "Glee Academy, classes and courses; assignments, quizzes, grades, syllabus and attendance. List actual courses before opening a particular class. For assignments, open the course Work tab, select View, then submit the required work."
  },
  "office-hours": {
    "label": "Studio Hours",
    "route": "/dashboard/office-hours",
    "description": "Studio Hours, office hours and appointments; find the appointment surface for booking or management subject to role."
  },
  "all-state": {
    "label": "All-State",
    "route": "/all-state",
    "description": "All-State reference directory for state audition requirements; do not invent dates, requirements or repertoire."
  },
  "all-state-cohorts": {
    "label": "All-State Roster",
    "route": "/dashboard/all-state",
    "description": "Director's All-State cohort and student roster management.",
    "access": "tenant admin only"
  },
  "my-all-state": {
    "label": "My All-State",
    "route": "/dashboard/my-all-state",
    "description": "Student's own All-State preparation and cohort information."
  },
  "all-state-admin": {
    "label": "All-State Data",
    "route": "/dashboard/all-state-admin",
    "description": "Platform staff editorial data for state requirements; not for ordinary tenant admins.",
    "access": "platform admin only"
  },
  "practice": {
    "label": "Practice",
    "route": "/dashboard/practice-recordings",
    "description": "Practice recording review for authorized staff; separate from Part Tracks and individual practice drills.",
    "access": "tenant admin only"
  },
  "studio": {
    "label": "Studio",
    "route": "/studio",
    "description": "recording studio, DAW, multitrack: create New session, title it, arm a track, set tempo/time signature/count-in, record, stop and edit clips on the timeline. Includes audio and MIDI tools."
  },
  "video": {
    "label": "Videos",
    "route": "/video",
    "description": "Videos, Video Library; organize streaming links and uploaded videos. A request to play a particular recording is not merely a request to open this page."
  },
  "music-tools": {
    "label": "Music Tools",
    "route": "/dashboard/music-tools",
    "description": "Music Tools, utility collection; open it for available instruments, theory and music utilities rather than invent individual buttons."
  },
  "songwriting": {
    "label": "Songwriting",
    "route": "/songwriting",
    "description": "Songwriting, lyric and chord charts; work on songs and chord charts in the editor."
  },
  "planner": {
    "label": "Concert Planner",
    "route": "/dashboard/concert-planner",
    "description": "Concert Planner, Programs; build a program from a template, set concert details, add and reorder pieces, manage roster sections and publish/share through the editor. Not private Notes."
  },
  "liturgy": {
    "label": "Liturgy Planner",
    "route": "/dashboard/liturgy",
    "description": "Liturgy Planner, Mass planning; organize liturgy and music around celebrations. Look up the liturgical day for actual readings and dates."
  },
  "worship-aids": {
    "label": "Worship Aids",
    "route": "/dashboard/worship-aids",
    "description": "Worship Aids; prepare and manage worship aid documents for liturgies; separate from the Mass plan itself."
  },
  "tour": {
    "label": "Travel Manager",
    "route": "/tour-manager",
    "description": "Travel Manager, tours, trips, itineraries and permission slips."
  },
  "seating-charts": {
    "label": "Seating Charts",
    "route": "/seating-charts",
    "description": "Ensemble seating, risers and charts; arrange performers visually and edit or view a saved chart."
  },
  "auditions": {
    "label": "Auditions",
    "route": "/dashboard/auditions",
    "description": "Audition management; organizer workflows for audition applications and evaluation."
  },
  "pr-hub": {
    "label": "PR Hub",
    "route": "/dashboard/pr-hub",
    "description": "Public relations, press and promotion workspace; distinguish from the public site."
  },
  "fan-page": {
    "label": "Fan Page",
    "route": "/admin/fan-page",
    "description": "Edit the Fan Page for the organization's fan audience; not the member dashboard.",
    "access": "tenant admin only"
  },
  "feeds": {
    "label": "Feeds",
    "route": "/dashboard/feeds",
    "description": "News feeds and article reading; distinguish saved or configured feeds from a fresh public web search."
  },
  "qr-codes": {
    "label": "QR Codes",
    "route": "/qr-generator",
    "description": "QR generator; create QR codes. Attendance check-in and ticket scanning have their own surfaces.",
    "access": "tenant admin only"
  },
  "shop": {
    "label": "Store Admin",
    "route": "/dashboard/shop",
    "description": "Store Admin, merchandise and commerce management; manage orders, customers, products and payments as authorized. Not the buyer Music Store.",
    "access": "tenant admin only"
  },
  "graduates": {
    "label": "Graduates Page",
    "route": "/dashboard/alumni",
    "description": "Graduates Page, alumni public-page editor rather than a general member roster.",
    "access": "tenant admin only"
  },
  "my-fees": {
    "label": "My Fees",
    "route": "/dashboard/my-fees",
    "description": "My Fees; view your own fees and payment status, use the payment interface for actual payments."
  },
  "fees-admin": {
    "label": "Fees",
    "route": "/dashboard/fees",
    "description": "Fees; authorized staff manage student fees and fee settings, distinct from My Fees.",
    "access": "tenant admin only"
  },
  "box-office": {
    "label": "Box Office",
    "route": "/dashboard/box-office",
    "description": "Ticketed event administration; connect Stripe if necessary, create New event, fill title/venue/date/capacity, save draft and manage tiers, publishing and check-in.",
    "access": "tenant admin only"
  },
  "finance": {
    "label": "Finance",
    "route": "/dashboard/finance",
    "description": "Finance, accounting and payment-related management; never infer amounts, balances or transactions without live authorized data."
  },
  "tickets": {
    "label": "Tickets",
    "route": "/box-office",
    "description": "Public concert tickets; select a concert, tier and quantity, review total and complete checkout yourself. Ticket QR codes arrive on the order page or confirmation link."
  },
  "fundraising": {
    "label": "Fundraising (T-Shirt Brothers)",
    "route": "/dashboard/fundraising",
    "description": "T-Shirt Brothers group fundraising storefront; partner provides apparel catalog/fulfillment. Different from the local Store Admin or Giving.",
    "access": "tenant admin only"
  },
  "giving": {
    "label": "Giving",
    "route": "/dashboard/giving",
    "description": "Giving and peer-to-peer donation campaign management, separate from apparel fundraising.",
    "access": "tenant admin only"
  },
  "people": {
    "label": "People",
    "route": "/dashboard/users",
    "description": "People, roster, member administration; search the current workspace's members, invite or edit through authorized controls. Never look across workspaces.",
    "access": "tenant admin only"
  },
  "parents": {
    "label": "Parents",
    "route": "/dashboard/workspace?tab=parents",
    "description": "Parents; workspace parent management, in Workspace Settings' Parents tab.",
    "access": "tenant admin only"
  },
  "attendance": {
    "label": "Attendance",
    "route": "/attendance",
    "description": "Attendance / roll call: use event or class attendance views. Students can scan the provided QR code or use the provided PIN; successful check-in displays Attendance Recorded."
  },
  "site-setup": {
    "label": "Site Setup",
    "route": "/admin/public-page",
    "description": "Site Setup, public website editor; create a page, add/reorder/edit its blocks, change theme and publish when reviewed. Distinct from viewing Public Site.",
    "access": "tenant admin only"
  },
  "partners": {
    "label": "Partners",
    "route": "/admin/partners",
    "description": "Platform/tenant partner administration as permitted, not the partner's own portal.",
    "access": "tenant admin only"
  },
  "analytics": {
    "label": "Analytics",
    "route": "/dashboard/analytics",
    "description": "Workspace analytics and reporting; exact numbers require real authorized data."
  },
  "settings": {
    "label": "Workspace Settings",
    "route": "/dashboard/workspace",
    "description": "Workspace Settings; navigation, branding, date card, parents and general settings; plan/billing only when available and authorized. Use profile or account settings for personal preferences."
  },
  "tenants": {
    "label": "Tenants",
    "route": "/admin/tenants",
    "description": "Platform tenant management; platform-admin only, never treat a tenant owner as a platform admin.",
    "access": "platform admin only"
  }
};

export function buildProductKnowledge(): string {
  return [
    'What GleeWorld is: one music-organization platform with separately branded, permission-scoped workspaces. Use the current workspace name when discussing its features; a custom domain is not a separate account or permission system.',
    'PRODUCT KNOWLEDGE: the following is a feature guide, not a list of granted permissions or proof of live contents. Explain what each feature does and give specific verified steps when asked. The current page-target list governs open_page; the guide keys are reference information, not permission to navigate.',
    ...Object.entries(PRODUCT_FEATURES).map(([key, f]) =>
      '- ' + f.label + ' [' + key + ']: ' + f.description + (f.access ? ' Access: ' + f.access + '.' : '')),
    'Additional features: Sight Reading Studio (sight singing, melodic/rhythmic drills and scoring); Notation Editor (score engraving); My World (personal tool shelf and home navigation); Prayer (daily readings and prayers); profile/account settings; user manual and support. These are not all independent open_page targets in every client. Use only listed targets and existing supported actions; if a subtool cannot be opened directly, explain its parent feature and the next step.',
    'Sign-in help: choose the correct organization/site, then sign in. Use Forgot your password? on the sign-in page for a reset. Students may need an invitation from their director. Never ask a user to share a password or API key in chat.',
    'Use the current authenticated workspace and the existing tools for actual courses, schedules, scores, people, payments or settings. Do not claim to have inspected a record or completed an action unless the relevant tool returns success. A navigation target or feature description does not grant data permissions.',
    'When asked what you know about this app, answer from this guide, grouped by topic, and explain further on request. You can describe restricted features at a high level, but do not imply the user has access. Do not guess about availability, pricing, UI steps, or tenant-specific data.',
  ].join('\n');
}
