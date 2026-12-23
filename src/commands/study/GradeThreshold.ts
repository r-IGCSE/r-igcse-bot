import type { DiscordClient } from "@/registry/DiscordClient";
import data from "@/thresholds.json";
import {
	ApplicationIntegrationType,
	type AutocompleteInteraction,
	EmbedBuilder,
	InteractionContextType,
	MessageFlags,
	SlashCommandBuilder,
} from "discord.js";
import BaseCommand, {
	type DiscordChatInputCommandInteraction,
} from "../../registry/Structure/BaseCommand";

// [paper, marks available, lowest mark for each grade (best first, 0 = not awarded)]
type Row = [paper: string, max: number, marks: number[]];
interface Syllabus {
	name: string;
	level: string;
	page: string;
	sessions: Record<string, Row[]>; // newest first
}

const syllabuses = data as unknown as Record<string, Syllabus>;
const syllabusChoices = Object.entries(syllabuses).map(([code, s]) => ({
	name: `${code} ${s.name} (${s.level})`,
	value: code,
}));

const scales: Record<number, string[]> = {
	5: ["A", "B", "C", "D", "E"],
	6: ["A*", "A", "B", "C", "D", "E"],
	7: ["A", "B", "C", "D", "E", "F", "G"],
	8: ["A*", "A", "B", "C", "D", "E", "F", "G"],
	9: ["9", "8", "7", "6", "5", "4", "3", "2", "1"],
};

const sessionName = (key: string) =>
	key[0].toUpperCase() + key.slice(1).replace("-", " ");

const matching = (
	choices: { name: string; value: string }[],
	typed: string,
) => {
	const words = typed.toLowerCase().split(" ");
	return choices
		.filter(({ name }) => {
			const lower = name.toLowerCase();
			return words.every((word) => lower.includes(word));
		})
		.slice(0, 25);
};

export function gradeFor([, , marks]: Row, mark: number) {
	const scale = scales[marks.length];
	const got = marks.findIndex((lowest) => lowest > 0 && mark >= lowest);
	let above = got === -1 ? marks.length - 1 : got - 1;
	while (above >= 0 && marks[above] === 0) above--;

	return {
		grade: got === -1 ? "U" : scale[got],
		next:
			above < 0
				? null
				: { grade: scale[above], needed: marks[above] - mark },
	};
}

const thresholdLine = ([, , marks]: Row) =>
	marks
		.map((lowest, i) =>
			lowest > 0 ? `**${scales[marks.length][i]}** ${lowest}` : "",
		)
		.filter(Boolean)
		.join(" · ");

export default class GradeThresholdCommand extends BaseCommand {
	constructor() {
		super(
			new SlashCommandBuilder()
				.setName("grade_threshold")
				.setDescription(
					"CAIE grade thresholds, and the grade your past paper mark would have got",
				)
				.addStringOption((option) =>
					option
						.setName("syllabus")
						.setDescription("Syllabus code or subject name")
						.setAutocomplete(true)
						.setRequired(true),
				)
				.addStringOption((option) =>
					option
						.setName("session")
						.setDescription("Exam session")
						.setAutocomplete(true)
						.setRequired(true),
				)
				.addStringOption((option) =>
					option
						.setName("paper")
						.setDescription(
							"Paper and variant, or the overall grade",
						)
						.setAutocomplete(true)
						.setRequired(true),
				)
				.addIntegerOption((option) =>
					option
						.setName("mark")
						.setDescription("Your mark, to see the grade it got")
						.setMinValue(0)
						.setRequired(false),
				)
				.setContexts(InteractionContextType.Guild)
				.setIntegrationTypes(ApplicationIntegrationType.GuildInstall),
		);
	}

	async execute(
		client: DiscordClient<true>,
		interaction: DiscordChatInputCommandInteraction,
	) {
		const code = interaction.options.getString("syllabus", true);
		const session = interaction.options.getString("session", true);
		const paper = interaction.options.getString("paper", true);
		const mark = interaction.options.getInteger("mark", false);

		const syllabus = Object.hasOwn(syllabuses, code)
			? syllabuses[code]
			: null;
		const row = syllabus?.sessions[session]?.find(([p]) => p === paper);

		if (!(syllabus && row)) {
			await interaction.reply({
				content:
					"No thresholds found for that. Please pick the syllabus, session and paper from the suggestions.",
				flags: MessageFlags.Ephemeral,
			});
			return;
		}

		const max = row[1];

		if (mark !== null && mark > max) {
			await interaction.reply({
				content: `${paper} is out of ${max}`,
				flags: MessageFlags.Ephemeral,
			});
			return;
		}

		const embed = new EmbedBuilder()
			.setTitle(`${syllabus.name} ${code}, ${sessionName(session)}`)
			.setURL(`https://lessicon.com/grade-thresholds/${syllabus.page}`)
			.setDescription(
				`**${paper}** (out of ${max})\n${thresholdLine(row)}`,
			)
			.setFooter({
				text: "From Cambridge's published grade threshold tables",
			})
			.setColor(0xf4b6c2);

		if (mark !== null) {
			const { grade, next } = gradeFor(row, mark);
			embed.addFields(
				{ name: "Mark", value: `${mark}/${max}`, inline: true },
				{ name: "Grade", value: grade, inline: true },
			);
			if (next) {
				embed.addFields({
					name: "Next grade",
					value: `${next.needed} more for ${next.grade}`,
					inline: true,
				});
			}
		}

		await interaction.reply({ embeds: [embed] });
	}

	async autoComplete(interaction: AutocompleteInteraction) {
		const { name, value } = interaction.options.getFocused(true);

		if (name === "syllabus") {
			await interaction.respond(matching(syllabusChoices, value));
			return;
		}

		const code = interaction.options.getString("syllabus") ?? "";
		const sessions = Object.hasOwn(syllabuses, code)
			? syllabuses[code].sessions
			: {};

		if (name === "session") {
			await interaction.respond(
				matching(
					Object.keys(sessions).map((key) => ({
						name: sessionName(key),
						value: key,
					})),
					value,
				),
			);
			return;
		}

		const rows =
			sessions[interaction.options.getString("session") ?? ""] ?? [];
		await interaction.respond(
			matching(
				rows.map(([paper]) => ({ name: paper, value: paper })),
				value,
			),
		);
	}
}
