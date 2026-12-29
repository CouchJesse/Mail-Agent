import type { Migration } from '../migrate'
import { migration0001 } from './0001_init'
import { migration0002 } from './0002_fts'
import { migration0003 } from './0003_p2_outbox_sync'
import { migration0004 } from './0004_pending_ops_error_category'
import { migration0005 } from './0005_p4_ai'
import { migration0006 } from './0006_ai_label_review'
import { migration0007 } from './0007_search_entities'
import { migration0008 } from './0008_p5_agent'
import { migration0009 } from './0009_p5_feedback_topics'
import { migration0010 } from './0010_p6_rules'
import { migration0011 } from './0011_p6_contacts'
import { migration0012 } from './0012_p6_calendar'
import { migration0013 } from './0013_mail_context_menu'
import { migration0014 } from './0014_account_management'
import { migration0015 } from './0015_fts_external_content'
import { migration0016 } from './0016_account_retention'
import { migration0017 } from './0017_outbox_client_token'
import { migration0018 } from './0018_dedupe_sent_copies'
import { migration0019 } from './0019_ai_local_gateway'
import { migration0020 } from './0020_attachment_source_hash'
import { migration0021 } from './0021_feedback_entries'

export const migrations: Migration[] = [
  migration0001,
  migration0002,
  migration0003,
  migration0004,
  migration0005,
  migration0006,
  migration0007,
  migration0008,
  migration0009,
  migration0010,
  migration0011,
  migration0012,
  migration0013,
  migration0014,
  migration0015,
  migration0016,
  migration0017,
  migration0018,
  migration0019,
  migration0020,
  migration0021,
]
