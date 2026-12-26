import { OnboardingContent } from '@/components/onboarding/OnboardingModal';
import { 
  Layout, 
  StickyNote, 
  CheckSquare, 
  Palette,
  Users,
  TrendingUp,
  FileText,
  Zap,
  Calendar,
  Mail,
  Inbox,
  Send,
  Globe,
  ClipboardList,
  CalendarCheck,
  MessageCircle,
  Share2,
  Star
} from 'lucide-react';

export const ONBOARDING_CONTENT: Record<string, OnboardingContent> = {
  canvas: {
    title: "Build your workspace",
    version: "3.0",
    completeLabel: "Choose a format",
    steps: [
      {
        title: "Choose what belongs on your canvas",
        icon: <Layout className="h-12 w-12 text-primary" />,
        tips: [
          "Lists — track tasks and repeatable work",
          "Notes — capture context and ideas",
          { text: "Whiteboards — sketch and brainstorm", needs: 'workspaceExtras' },
          { text: "Wireframes — plan screens and layouts", needs: 'workspaceExtras' },
          { text: "Vaults — protect sensitive information", needs: 'vault' }
        ]
      },
      {
        title: "Arrange it around the way you work",
        icon: <Palette className="h-12 w-12 text-primary" />,
        tips: [
          "Drag items anywhere on the canvas",
          "Resize content to match its importance",
          "Search and filter across your workspace",
          { text: "Share individual items when needed", needs: 'sharing' }
        ]
      }
    ]
  },

lists: {
    title: "Welcome to Lists",
    version: "1.0",
    steps: [
      {
        title: "Create Lists",
        icon: <CheckSquare className="h-12 w-12 text-primary" />,
        tips: [
          "Click 'New List' to create a list",
          "Add items with the '+' button",
          "Check boxes to mark items complete",
          "Drag to reorder items"
        ]
      },
      {
        title: "Categories & Colors",
        icon: <Palette className="h-12 w-12 text-primary" />,
        tips: [
          "Assign categories like 'Work', 'Personal', 'Shopping'",
          "Choose colors for easy identification",
          "Filter lists by category",
          "Search across all lists"
        ]
      }
    ]
  },

  notes: {
    title: "Welcome to Notes",
    version: "1.0",
    steps: [
      {
        title: "Create Notes",
        icon: <StickyNote className="h-12 w-12 text-primary" />,
        tips: [
          "Click 'New Note' to start writing",
          "Use rich text formatting",
          "Add links and images",
          "Organize with categories"
        ]
      },
      {
        title: "Sticky Note Style",
        icon: <Palette className="h-12 w-12 text-primary" />,
        tips: [
          "Choose from multiple colors",
          "Resize notes to fit content",
          "Position anywhere on canvas",
          "Stack related notes together"
        ]
      }
    ]
  },

  whiteboards: {
    title: "Welcome to Whiteboards",
    version: "1.0",
    steps: [
      {
        title: "Draw & Sketch",
        icon: <Palette className="h-12 w-12 text-primary" />,
        tips: [
          "Use drawing tools to sketch",
          "Add shapes and connectors",
          "Insert text and labels",
          "Export as images"
        ]
      }
    ]
  },

  contacts: {
    title: "Welcome to CRM",
    version: "1.0",
    steps: [
      {
        title: "Contact Management",
        icon: <Users className="h-12 w-12 text-primary" />,
        tips: [
          "Add contacts with full details",
          "Track interaction history",
          "Tag and categorize contacts",
          { text: "Import from CSV files", needs: 'bulk' }
        ]
      },
      {
        title: "Communication",
        needs: 'messaging',
        icon: <Mail className="h-12 w-12 text-primary" />,
        tips: [
          "Send emails directly from CRM",
          "Log calls and meetings",
          "Set reminders for follow-ups",
          "View complete communication history"
        ]
      }
    ]
  },

  pipelines: {
    title: "Welcome to Pipelines",
    version: "1.0",
    steps: [
      {
        title: "Sales Pipeline",
        icon: <TrendingUp className="h-12 w-12 text-primary" />,
        tips: [
          "Drag deals between stages",
          "Track deal values and probabilities",
          "Set expected close dates",
          "Monitor pipeline health"
        ]
      }
    ]
  },

  invoices: {
    title: "Estimates, invoices and payments",
    version: "2.0",
    completeLabel: "Explore sales tools",
    steps: [
      {
        title: "Price and bill your work",
        icon: <FileText className="h-12 w-12 text-primary" />,
        tips: [
          "Estimates — propose a price and record approval",
          "Invoices — bill completed or in-progress work",
          { text: "Recurring invoices — automate repeat billing", needs: 'recurring' },
          "Products — reuse your standard services and prices",
          "Payments — record what a client has paid"
        ]
      },
      {
        title: "Track what gets paid",
        icon: <TrendingUp className="h-12 w-12 text-primary" />,
        tips: [
          "See draft, sent, paid, and overdue work",
          "Review payment activity in one place",
          "Follow up on outstanding balances",
          "Keep every transaction tied to its client"
        ]
      }
    ]
  },

  automations: {
    title: "Welcome to Automations",
    version: "1.0",
    steps: [
      {
        title: "Workflow Builder",
        icon: <Zap className="h-12 w-12 text-primary" />,
        tips: [
          "Drag and drop to build workflows",
          "Set triggers and conditions",
          "Connect multiple actions",
          "Test before activating"
        ]
      },
      {
        title: "Common Automations",
        icon: <Mail className="h-12 w-12 text-primary" />,
        tips: [
          "Auto-respond to new contacts",
          "Schedule follow-up emails",
          "Assign tasks automatically",
          "Move deals through pipelines"
        ]
      }
    ]
  },

  calendars: {
    title: "Explore Scheduling",
    version: "2.0",
    completeLabel: "Explore scheduling",
    steps: [
      {
        title: "Make your time bookable",
        icon: <Calendar className="h-12 w-12 text-primary" />,
        tips: [
          "Calendars — define availability and booking rules",
          "Bookings — manage upcoming appointments",
          "Share booking links with clients",
          "Use reminders to reduce missed meetings"
        ]
      },
      {
        title: "Keep your calendars connected",
        icon: <CalendarCheck className="h-12 w-12 text-primary" />,
        tips: [
          "Calendar integrations — connect supported providers",
          "Choose which calendars affect availability",
          "Keep Itemize bookings visible in your schedule",
          "Review integration status when something changes"
        ]
      }
    ]
  },

  dashboard: {
    title: "Welcome to Your Dashboard",
    version: "1.0",
    steps: [
      {
        title: "Overview",
        icon: <Layout className="h-12 w-12 text-primary" />,
        tips: [
          "View recent items and activity",
          "Monitor important metrics",
          "Quick access to all features",
          "Customize your dashboard layout"
        ]
      }
    ]
  },

  inbox: {
    title: "Explore Communications",
    version: "2.0",
    completeLabel: "Explore communications",
    steps: [
      {
        title: "Bring conversations together",
        icon: <Inbox className="h-12 w-12 text-primary" />,
        tips: [
          "Inbox — review and reply to conversations",
          "Chat Widget — capture website conversations",
          "Social — connect supported social channels",
          "Close or archive conversations when resolved"
        ]
      },
      {
        title: "Meet customers where they reach you",
        icon: <MessageCircle className="h-12 w-12 text-primary" />,
        tips: [
          "Customize the website chat experience",
          "Connect only the channels you need",
          "Keep replies associated with the right contact",
          "Use conversation status to organize follow-up"
        ]
      }
    ]
  },

  campaigns: {
    title: "Explore Campaigns",
    version: "2.0",
    completeLabel: "Explore campaigns",
    steps: [
      {
        title: "Reach the right audience",
        icon: <Send className="h-12 w-12 text-primary" />,
        tips: [
          "Segments — define reusable audiences",
          "Campaigns — compose, schedule, and send",
          "Email templates — standardize recurring messages",
          "SMS templates — prepare concise text outreach"
        ]
      },
      {
        title: "Learn from every send",
        icon: <TrendingUp className="h-12 w-12 text-primary" />,
        tips: [
          "Track delivery before judging engagement",
          "Compare opens and clicks over time",
          "Reuse strong messages as templates",
          "Keep targeting decisions in your segments"
        ]
      }
    ]
  },

  pages: {
    title: "Explore Pages & Forms",
    version: "2.0",
    completeLabel: "Explore pages and forms",
    steps: [
      {
        title: "Publish a focused destination",
        icon: <Globe className="h-12 w-12 text-primary" />,
        tips: [
          "Start with a page structure that fits the goal",
          "Apply your content and visual identity",
          "Keep each page focused on one action",
          "Share the published link wherever you need it"
        ]
      },
      {
        title: "Collect the information you need",
        icon: <ClipboardList className="h-12 w-12 text-primary" />,
        tips: [
          "Forms — choose fields and validation rules",
          "Use standalone forms or connect them to pages",
          "Review submissions in Itemize",
          "Turn useful responses into contact context"
        ]
      }
    ]
  },

  forms: {
    title: "Welcome to Forms",
    version: "1.0",
    steps: [
      {
        title: "Form Builder",
        icon: <ClipboardList className="h-12 w-12 text-primary" />,
        tips: [
          "Drag and drop field types",
          "Set required fields and validation",
          "Embed forms on your website",
          "Auto-create contacts from submissions"
        ]
      }
    ]
  },

  bookings: {
    title: "Welcome to Bookings",
    version: "1.0",
    steps: [
      {
        title: "Booking Management",
        icon: <CalendarCheck className="h-12 w-12 text-primary" />,
        tips: [
          "View bookings by status",
          "See customer details and notes",
          "Confirm or cancel appointments",
          "Send reminders to customers"
        ]
      }
    ]
  },

  chat_widget: {
    title: "Welcome to Chat Widget",
    version: "1.0",
    steps: [
      {
        title: "Live Chat Setup",
        icon: <MessageCircle className="h-12 w-12 text-primary" />,
        tips: [
          "Customize colors and messages",
          "Set online/offline modes",
          "Copy embed code for your site",
          "Conversations appear in your Inbox"
        ]
      }
    ]
  },

  social: {
    title: "Welcome to Social",
    version: "1.0",
    steps: [
      {
        title: "Social Channels",
        icon: <Share2 className="h-12 w-12 text-primary" />,
        tips: [
          "Connect Facebook pages",
          "Connect Instagram accounts",
          "Reply to messages and comments",
          "Track engagement across platforms"
        ]
      }
    ]
  },

  reputation: {
    title: "Explore Reputation",
    version: "2.0",
    completeLabel: "Explore reputation",
    steps: [
      {
        title: "Build a repeatable review loop",
        icon: <Star className="h-12 w-12 text-primary" />,
        tips: [
          "Reviews — monitor feedback in one place",
          "Review Requests — invite customers to respond",
          "Widgets — publish selected reputation signals",
          "Track rating and response patterns over time"
        ]
      }
    ]
  }
};
