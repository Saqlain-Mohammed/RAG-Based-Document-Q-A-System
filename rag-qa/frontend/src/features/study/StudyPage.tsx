import { useState } from 'react';
import { useWorkspace } from '@/hooks/useWorkspace';
import { useToast } from '@/hooks/useToast';
import { useAsync } from '@/hooks/useAsync';
import { useSpeech } from '@/hooks/useSpeech';
import { studyService } from '@/services';
import { errorMessage } from '@/lib/apiClient';
import { FeaturePage, SelectionGate } from '@/components/common';
import { Button, EmptyState, ErrorState, Icon, Input, LoadingState, Markdown, Select } from '@/components/ui';
import { STUDY_KINDS } from '@/constants';
import { FlashcardItem } from './FlashcardItem';
import { McqItem } from './McqItem';
import { ShortAnswerItem } from './ShortAnswerItem';
import { ProgressPanel } from './ProgressPanel';
import type { Flashcard, McqItem as McqItemType, ShortAnswerItem as ShortAnswerItemType, StudyKind, StudyProgress, StudySet } from '@/types';

/** F17: generate MCQs, flashcards, short-answer questions, or study notes. */
export function StudyPage() {
  const { selectedDocs } = useWorkspace();
  const { notify } = useToast();
  const speech = useSpeech();

  const [kind, setKind] = useState<StudyKind>('mcq');
  const [topic, setTopic] = useState('');
  const [showProgress, setShowProgress] = useState(false);

  const generate = useAsync<StudySet, [string[], StudyKind, string]>(
    (docIds, k, t) => studyService.generate(docIds, k, { count: 8, topic: t }),
  );
  const progress = useAsync<StudyProgress, []>(() => studyService.progress());

  async function handleGenerate() {
    setShowProgress(false);
    try {
      await generate.run(
        selectedDocs.map((d) => d.doc_id),
        kind,
        topic.trim(),
      );
    } catch (err) {
      notify(errorMessage(err, 'Could not generate study material.'), 'error');
    }
  }

  async function handleShowProgress() {
    setShowProgress(true);
    try {
      await progress.run();
    } catch (err) {
      notify(errorMessage(err, 'Could not load your progress.'), 'error');
    }
  }

  const set = generate.data;

  return (
    <FeaturePage
      toolbar={
        <>
          <Select
            aria-label="Study format"
            value={kind}
            options={STUDY_KINDS.map((k) => ({ value: k.value, label: k.label }))}
            onChange={(event) => setKind(event.target.value as StudyKind)}
          />
          <Input
            aria-label="Topic"
            placeholder="Topic (optional)"
            value={topic}
            onChange={(event) => setTopic(event.target.value)}
          />
          <Button variant="primary" size="sm" onClick={() => void handleGenerate()} loading={generate.loading}>
            Generate
          </Button>
          <Button variant="ghost" size="sm" onClick={() => void handleShowProgress()}>
            My progress
          </Button>
          {speech.supported ? (
            <Button
              variant="ghost"
              size="sm"
              onClick={speech.toggle}
              title="Read questions aloud using your browser's speech synthesis. Audio never leaves your device."
            >
              <Icon name="speaker" size={13} /> Speech {speech.enabled ? 'on' : 'off'}
            </Button>
          ) : null}
        </>
      }
    >
      <SelectionGate count={selectedDocs.length} min={1} actionLabel="Studying">
        {showProgress ? (
          progress.loading ? (
            <LoadingState label="Loading your progress…" />
          ) : progress.error ? (
            <ErrorState description={progress.error} />
          ) : progress.data ? (
            <ProgressPanel progress={progress.data} />
          ) : null
        ) : generate.loading ? (
          <LoadingState label="Building study material from your documents…" />
        ) : generate.error ? (
          <ErrorState description={generate.error} action={{ label: 'Try again', onClick: () => void handleGenerate() }} />
        ) : !set ? (
          <EmptyState
            icon="graduation"
            title="Ready to study"
            description="Pick a format and click Generate to create study material."
          />
        ) : set.kind === 'summary' ? (
          <div>
            <Markdown content={set.markdown ?? ''} />
            {set.provenance ? <p className="comparison-view__provenance">{set.provenance}</p> : null}
          </div>
        ) : !set.items || set.items.length === 0 ? (
          <EmptyState
            icon="graduation"
            title="Nothing generated"
            description="No study material could be generated with citations from these documents."
          />
        ) : set.kind === 'flashcards' ? (
          <div>
            {(set.items as Flashcard[]).map((card, index) => (
              <FlashcardItem key={index} card={card} index={index} onReveal={speech.speak} />
            ))}
          </div>
        ) : set.kind === 'mcq' ? (
          <div>
            {(set.items as McqItemType[]).map((item, index) => (
              <McqItem key={index} item={item} index={index} setId={set.study_set_id} onRead={speech.speak} />
            ))}
          </div>
        ) : (
          <div>
            {(set.items as ShortAnswerItemType[]).map((item, index) => (
              <ShortAnswerItem key={index} item={item} index={index} setId={set.study_set_id} onRead={speech.speak} />
            ))}
          </div>
        )}
      </SelectionGate>
    </FeaturePage>
  );
}
