import { voteChain, type ArenaState } from "@/lib/arena";
import { ms, modelName, num, providerOf } from "@/lib/format";
import type { Vote } from "@/lib/types";
import { Box, ChoiceTag, Tag } from "./ui";

/**
 * What this vote went through before it counted, from flexrouter's journeys:
 * ✕ models that failed, ⊘ answers that didn't count, ● the model that voted.
 * Nothing is shown for a vote that went straight through.
 */
function Chain({ vote }: { vote: Vote }) {
  const chain = voteChain(vote);
  if (!chain.some((l) => l.kind !== "answered")) return null;
  return (
    <div className="chain" aria-label="Failover">
      {chain.map((l, i) => (
        <span key={i}>
          {l.kind === "answered" ? (
            <span className="hit">● {modelName(l.model)}</span>
          ) : (
            <>
              <span className={l.kind === "failed" ? "skip" : "rejected"} title={l.note}>
                {l.kind === "failed" ? "✕" : "⊘"} {modelName(l.model)}
              </span>
              <span className="arrow"> →</span>
            </>
          )}
        </span>
      ))}
      {vote.status === "failed" && <span className="skip">no vote</span>}
    </div>
  );
}

/**
 * The model's reasoning, folded away: live while it's still answering, then
 * the reason it gave for every option, the one it picked first. One element
 * for the whole life of the card, so it stays open (or closed) as the vote
 * finishes.
 */
function Reasoning({ vote, choices }: { vote: Vote; choices: string[] }) {
  const done = vote.status === "done";
  if (!done && !(vote.status === "streaming" && vote.model)) return null;
  const ordered = vote.choice ? [vote.choice, ...choices.filter((c) => c !== vote.choice)] : choices;
  return (
    <details className="reasoning">
      <summary>Reasoning</summary>
      {done ? (
        <ul className="reasons">
          {ordered.map((c) => (
            <li key={c} className={c === vote.choice ? "picked" : undefined}>
              <b>{c}</b>
              {vote.reasons[c] || <span className="dim">no reason given</span>}
            </li>
          ))}
        </ul>
      ) : (
        <p className="reasoning-live cursor">{vote.text}</p>
      )}
    </details>
  );
}

function VoteCard({ vote, choices }: { vote: Vote; choices: string[] }) {
  return (
    <article className={`vote ${vote.status}`}>
      <div className="vote-head">
        {vote.model && <Tag>{providerOf(vote.model)}</Tag>}
        <span className="vote-model" title={vote.model ?? undefined}>
          {vote.model ? modelName(vote.model) : vote.status === "failed" ? "no model" : "routing…"}
        </span>
        {vote.status === "done" && vote.choice && <ChoiceTag choices={choices} choice={vote.choice} />}
        {vote.status === "streaming" && <Tag tone="blue">{vote.model ? "deciding" : "asking flexrouter"}</Tag>}
        {vote.status === "failed" && <Tag tone="bad">no vote</Tag>}
      </div>
      <Chain vote={vote} />
      {vote.status === "failed" && vote.error && <p className="vote-text dim">{vote.error}</p>}
      <Reasoning vote={vote} choices={choices} />
      {vote.status === "done" && (
        <div className="vote-foot">
          {vote.ms !== undefined && <span className="n">{ms(vote.ms)}</span>}
          {vote.usage && <span className="n">{num(vote.usage.in + vote.usage.out)} tok</span>}
        </div>
      )}
    </article>
  );
}

export function VoteGrid({ state }: { state: ArenaState }) {
  if (state.votes.length === 0) return null;
  return (
    <Box title="Votes" sub="one model each, picked by flexrouter; a model repeats only once none is left" flush>
      <div className="vote-grid">
        {state.votes.map((v) => (
          <VoteCard key={v.slot} vote={v} choices={state.choices} />
        ))}
      </div>
    </Box>
  );
}
