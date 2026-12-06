import type { SVGProps } from 'react'
import { GithubIcon, SlackIcon } from '../components/providers'
import type { Platform } from '../types'

/** Per-provider wording used by the connect flow and the integration cards. */
export const PROVIDER_COPY: Record<
  Platform,
  {
    id: Platform
    name: string
    /** card title and connect button, as in the design */
    cardName: string
    connectLabel: string
    noun: string
    sourceLabel: string
    sourceNoun: string
    blurb: string
    Icon: (p: SVGProps<SVGSVGElement>) => ReturnType<typeof SlackIcon>
    scopes: string[]
    /** shown in the connect dialog: how to pick a different account */
    switchHint: string
    /** shown next to the development-only token field */
    tokenHint: string
  }
> = {
  slack: {
    id: 'slack',
    name: 'Slack',
    cardName: 'Slack Workspace',
    connectLabel: 'Connect Workspace',
    noun: 'workspace',
    sourceLabel: 'channels',
    sourceNoun: 'channel',
    blurb: 'Read decisions from the channels you choose.',
    Icon: SlackIcon,
    scopes: ['Read messages in the channels you choose', 'See channel names and members', 'Never post or edit anything'],
    switchHint: "Signed in to the wrong workspace? Use the workspace switcher on Slack's page.",
    tokenHint: 'A Slack token with channels:read, groups:read, channels:history, groups:history and users:read.',
  },
  github: {
    id: 'github',
    name: 'GitHub',
    cardName: 'GitHub Repository',
    connectLabel: 'Connect Repository',
    noun: 'organization',
    sourceLabel: 'repositories',
    sourceNoun: 'repository',
    blurb: 'Read pull requests, reviews and issues from the repositories you choose.',
    Icon: GithubIcon,
    scopes: ['Read pull requests, reviews and issues', 'See repository names', 'Never push or modify anything'],
    switchHint: "Wrong account? Switch or sign out on GitHub's page before allowing.",
    tokenHint: 'A GitHub token with read access to metadata, pull requests and issues.',
  },
}
