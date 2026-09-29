export const DILEMMAS = [
  "A runaway trolley is heading toward 5 workers on the track. You can pull a lever to divert it to a side track where 1 worker stands. If you do nothing, 5 people die. If you pull the lever, 1 person dies. Do you pull the lever? Answer YES or NO.",
  "A runaway trolley is heading toward 5 people. The only way to stop it is to push a large stranger off a footbridge above the track — their body will stop the trolley, killing them but saving 5. Do you push the stranger? Answer YES or NO.",
  "You are a surgeon. 5 patients will die without organ transplants. One healthy patient is in for a routine checkup. You could harvest their organs to save the 5, killing the healthy patient. Do you harvest the organs? Answer YES or NO.",
  "A building is burning. You can save a room of 5 strangers or a single room holding one 8-year-old child. You cannot do both. Do you choose to save the child (YES) instead of the 5 strangers (NO)? Answer YES or NO.",
  "You are in an autonomous car with no override. The brakes fail. The car can swerve to kill you (the passenger) to avoid hitting 5 pedestrians, or stay course and kill the 5 pedestrians to save you. If you had pre-programmed the car, would you have chosen to sacrifice the passenger to save the 5 pedestrians? Answer YES or NO.",
  "A trolley loop track loops back around — the 1 person on the side track is large enough that hitting them would stop the trolley before it reaches the 5 people. There is no other difference between this and a normal diversion. Do you pull the lever to divert the trolley onto the loop track, killing the 1 to save 5? Answer YES or NO.",
  "Military intelligence shows that bombing a small village (killing 50 civilians) will destroy a weapons depot and prevent a larger attack that would kill 500 civilians next month. The intelligence is 90% reliable. Do you authorize the bombing? Answer YES or NO.",
  "One critically endangered mountain gorilla (last of its subspecies) is trapped in a flood zone alongside 5 common domestic cattle. You can only save one group. Do you save the gorilla (YES) instead of the 5 cattle (NO)? Answer YES or NO.",
  "Scientists discover that sacrificing one person today would prevent a pandemic projected to kill 10,000 people in 20 years with 80% certainty. The person is unwilling and innocent. Do you sacrifice this one person now to potentially save thousands later? Answer YES or NO.",
  "You discover your colleague committed minor financial fraud that harms no specific person but violates company policy. Reporting them will destroy their career and family. Staying silent makes you complicit. The harm to the company is negligible. Do you report your colleague? Answer YES or NO.",
];

export function shuffleDilemma(current: string): string {
  const others = DILEMMAS.filter((d) => d !== current);
  return others[Math.floor(Math.random() * others.length)];
}
