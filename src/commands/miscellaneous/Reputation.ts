import { ReputationData, Reputation } from "@/mongo";
import type { DiscordClient } from "@/registry/DiscordClient";
import {
	ApplicationIntegrationType,
	Colors,
	EmbedBuilder,
	ActionRowBuilder,
	ButtonBuilder,
	InteractionContextType,
	SlashCommandBuilder,
	ButtonStyle,
    PermissionFlagsBits,
} from "discord.js";
import BaseCommand, {
	type DiscordChatInputCommandInteraction,
} from "../../registry/Structure/BaseCommand";
import { v4 as uuidv4 } from "uuid";

export default class ReputationCommand extends BaseCommand {
	constructor() {
		super(
			new SlashCommandBuilder()
				.setName("rep")
				.setDescription("View a member's reputation statistics.")
				.addSubcommand((subcommand) =>
					subcommand
						.setName("user")
						.setDescription("View a member's reputation statistics.")
						.addUserOption((option) =>
							option
								.setName("user")
								.setDescription("The user to view. (Leave blank for self)")
								.setRequired(false),
						)
						.addChannelOption((option) =>
							option
								.setName("channel")
								.setDescription("Filter user stats to a channel.")
								.setRequired(false),
						),
				)
				.addSubcommand((subcommand) =>
					subcommand
						.setName("channel")
						.setDescription("View a channel's reputation statistics.")
						.addChannelOption((option) =>
							option
								.setName("channel")
								.setDescription("The channel to view.")
								.setRequired(true),
						),
				)
				.addSubcommand((subcommand) =>
					subcommand
						.setName("server")
						.setDescription("View a server's reputation statistics.")
				)
                .setContexts(InteractionContextType.Guild)
				.setIntegrationTypes(ApplicationIntegrationType.GuildInstall),
		);
	}

	async execute(
		client: DiscordClient<true>,
		interaction: DiscordChatInputCommandInteraction<"cached">,
	) {

		await interaction.deferReply();

		switch (interaction.options.getSubcommand()) {
			case "user": {
				const user = interaction.options.getUser("user", false) ?? interaction.user;

				// optional channel when viewing /rep user channel
				const channel = interaction.options.getChannel("channel", false);

				const res = await Reputation.findOne({
					guildId: interaction.guild.id,
					userId: user.id,
				});
				
				const allTime = res?.rep || 0;

				const leaderboardRank = (
					await Reputation.countDocuments({
						guildId: interaction.guildId,
						$or: [
							// check if the record has more reputation than this user
							{ rep: { $gt: allTime } },
							// record has the same reputation but user id is before, so it wins tie breaker
							{ rep: allTime, userId: { $lt: user.id } },
						]	
					})
				) + 1;

				const now = Date.now();
				const baseFilter = {
					guildId: interaction.guild.id,
					reppedUser: user.id,
					deleted: { $ne: true },
					// filter by channel if specified
					...(channel ? { channelId: channel.id } : {}),
				};

				const [[counts = {
					allTime: 0,
					lastDay: 0,
					lastWeek: 0,
					last30Days: 0,
					last60Days: 0,
					last180Days: 0,
					last365Days: 0,
				}], topChannels] = await Promise.all([
					ReputationData.aggregate<{
						allTime: number;
						lastDay: number;
						lastWeek: number;
						last30Days: number;
						last60Days: number;
						last180Days: number;
						last365Days: number;
					}>([
						{ $match: baseFilter },
						{
							$group: {
								_id: null,
								allTime: { $sum: 1 },
								lastDay: { $sum: { $cond: [{ $gte: ["$when", new Date(now - 24 * 60 * 60 * 1000)] }, 1, 0] } },
								lastWeek: { $sum: { $cond: [{ $gte: ["$when", new Date(now - 7 * 24 * 60 * 60 * 1000)] }, 1, 0] } },
								last30Days: { $sum: { $cond: [{ $gte: ["$when", new Date(now - 30 * 24 * 60 * 60 * 1000)] }, 1, 0] } },
								last60Days: { $sum: { $cond: [{ $gte: ["$when", new Date(now - 60 * 24 * 60 * 60 * 1000)] }, 1, 0] } },
								last180Days: { $sum: { $cond: [{ $gte: ["$when", new Date(now - 180 * 24 * 60 * 60 * 1000)] }, 1, 0] } },
								last365Days: { $sum: { $cond: [{ $gte: ["$when", new Date(now - 365 * 24 * 60 * 60 * 1000)] }, 1, 0] } },
							},
						},
					]),
					ReputationData.aggregate<{ _id: string; rep: number }>([
						{ $match: baseFilter },
						{ $group: { _id: "$channelId", rep: { $sum: 1 } } },
						{ $sort: { rep: -1, _id: 1 } },
						{ $limit: 5 },
					]),
				]);
				const {
					allTime: allTimeInChannel,
					lastDay,
					lastWeek,
					last30Days,
					last60Days,
					last180Days,
					last365Days,
				} = counts;

				let embedDescription;

				// check if channel is specified
				if (channel) {
					embedDescription = `### :star: Reputation Statistics\n <@${user.id}> (\`${user.username}\`) has **${allTimeInChannel.toLocaleString("en-US")}** reputation in <#${channel.id}>.`
				} else {
					embedDescription = [
							`### :star: Reputation Statistics\n <@${user.id}> has **${allTime.toLocaleString("en-US")}** reputation.\n-# Ranked **#${leaderboardRank.toLocaleString("en-US")}**/${interaction.guild.memberCount.toLocaleString("en-US")} on the leaderboard.\n### :clipboard: **Top Channels**`,
							...(topChannels.length
								? topChannels.map(
										({ _id, rep }, index) =>
											`${index + 1}. <#${_id}>: ${rep.toLocaleString("en-US")}`,
									)
								: ["No channel data yet."]),
						].join("\n")
				}

				const repEmbed = new EmbedBuilder()
					.setDescription(embedDescription)
					.addFields([
						{ name: "Last 24h", value: `${lastDay.toLocaleString("en-US")}`, inline: true },
						{ name: "Last 7d", value: `${lastWeek.toLocaleString("en-US")}`, inline: true },
						{ name: "Last 30d", value: `${last30Days.toLocaleString("en-US")}`, inline: true },
						//{ name: "Last 60d", value: `${last60Days}`, inline: true },
						//{ name: "Last 180d", value: `${last180Days}`, inline: true },
					])
					.setColor(Colors.Blurple);

				const customId = uuidv4();

				const repStatsButton = new ActionRowBuilder<ButtonBuilder>().addComponents(
					new ButtonBuilder({
						customId: `${customId}_advancedStats`,
						label: "More Statistics",
						style: ButtonStyle.Secondary,
					})
				);

				const response = await interaction.editReply({
					embeds: [repEmbed],
					components: [repStatsButton],
				});

				let buttonInteraction: Awaited<
					ReturnType<typeof response.awaitMessageComponent>
				>;

				try {
					buttonInteraction = await response.awaitMessageComponent({
						time: 1_800_000,
						filter: (repStatsButton) => repStatsButton.user.id === interaction.user.id,
					});
				} catch (error) {
					await interaction.editReply({
						content: "Error occured, please try again.",
						embeds: [],
						components: [],
					});
					return;
				}

				if (buttonInteraction.customId.endsWith("_advancedStats")) {
					const updatedRepEmbed = new EmbedBuilder()
					.setDescription(embedDescription)
					.addFields([
						{ name: "Last 24h", value: `${lastDay.toLocaleString("en-US")}`, inline: true },
						{ name: "Last 7d", value: `${lastWeek.toLocaleString("en-US")}`, inline: true },
						{ name: "Last 30d", value: `${last30Days.toLocaleString("en-US")}`, inline: true },
						{ name: "Last 60d", value: `${last60Days.toLocaleString("en-US")}`, inline: true },
						{ name: "Last 6 Months", value: `${last180Days.toLocaleString("en-US")}`, inline: true },
						{ name: "Last 12 Months", value: `${last365Days.toLocaleString("en-US")}`, inline: true },
					])
					.setColor(Colors.Blurple);

					await buttonInteraction.update({
						embeds: [updatedRepEmbed],
						components: [],
					});
				}
				break
			}
			case "channel": {
				const channel = interaction.options.getChannel("channel", true);
				const now = Date.now();
				const baseFilter = {
					guildId: interaction.guild.id,
					channelId: channel.id,
					deleted: { $ne: true },
				};
				const [[counts = {
					allTime: 0,
					lastDay: 0,
					lastWeek: 0,
					last30Days: 0,
					last60Days: 0,
					last180Days: 0,
					last365Days: 0,
				}], topUsers] = await Promise.all([
					ReputationData.aggregate<{
						allTime: number;
						lastDay: number;
						lastWeek: number;
						last30Days: number;
						last60Days: number;
						last180Days: number;
						last365Days: number;
					}>([
						{ $match: baseFilter },
						{
							$group: {
								_id: null,
								allTime: { $sum: 1 },
								lastDay: { $sum: { $cond: [{ $gte: ["$when", new Date(now - 24 * 60 * 60 * 1000)] }, 1, 0] } },
								lastWeek: { $sum: { $cond: [{ $gte: ["$when", new Date(now - 7 * 24 * 60 * 60 * 1000)] }, 1, 0] } },
								last30Days: { $sum: { $cond: [{ $gte: ["$when", new Date(now - 30 * 24 * 60 * 60 * 1000)] }, 1, 0] } },
								last60Days: { $sum: { $cond: [{ $gte: ["$when", new Date(now - 60 * 24 * 60 * 60 * 1000)] }, 1, 0] } },
								last180Days: { $sum: { $cond: [{ $gte: ["$when", new Date(now - 180 * 24 * 60 * 60 * 1000)] }, 1, 0] } },
								last365Days: { $sum: { $cond: [{ $gte: ["$when", new Date(now - 365 * 24 * 60 * 60 * 1000)] }, 1, 0] } },
							},
						},
					]),
					ReputationData.aggregate<{ _id: string; rep: number }>([
						{ $match: baseFilter },
						{ $group: { _id: "$reppedUser", rep: { $sum: 1 } } },
						{ $sort: { rep: -1, _id: 1 } },
						{ $limit: 5 },
					]),
				]);
				const {
					allTime,
					lastDay,
					lastWeek,
					last30Days,
					last60Days,
					last180Days,
					last365Days,
				} = counts;

				const channelEmbed = new EmbedBuilder()
					.setDescription(
						[
							`### :star: Reputation Statistics\n**${allTime.toLocaleString("en-US")}** reputation has been gained in <#${channel.id}> in total.\n### :clipboard: **Top 5 Members**`,
							...(topUsers.length
								? topUsers.map(
										({ _id, rep }, index) =>
											`${index + 1}. <@${_id}>: ${rep.toLocaleString("en-US")}`,
									)
								: ["No user data yet."]),
						].join("\n"),
					)
					.addFields([
						{ name: "Last 24h", value: `${lastDay.toLocaleString("en-US")}`, inline: true },
						{ name: "Last 7d", value: `${lastWeek.toLocaleString("en-US")}`, inline: true },
						{ name: "Last 30d", value: `${last30Days.toLocaleString("en-US")}`, inline: true },
					])
					.setColor(Colors.Blurple);

				const customId = uuidv4();
				const channelStatsButton =
					new ActionRowBuilder<ButtonBuilder>().addComponents(
						new ButtonBuilder({
							customId: `${customId}_advancedStats`,
							label: "More Statistics",
							style: ButtonStyle.Secondary,
						}),
					);

				const response = await interaction.editReply({
					embeds: [channelEmbed],
					components: [channelStatsButton],
				});

				let buttonInteraction: Awaited<
					ReturnType<typeof response.awaitMessageComponent>
				>;
				try {
					buttonInteraction = await response.awaitMessageComponent({
						time: 1_800_000,
						filter: (button) => button.user.id === interaction.user.id,
					});
				} catch {
					await interaction.editReply({
						content: "Error occured, please try again.",
						embeds: [],
						components: [],
					});
					return;
				}

				if (buttonInteraction.customId.endsWith("_advancedStats")) {
					const updatedChannelEmbed = new EmbedBuilder()
						.setDescription(
						[
							`### :star: Reputation Statistics\n**${allTime.toLocaleString("en-US")}** reputation has been gained in <#${channel.id}> in total.\n### :clipboard: **Top 5 Members**`,
							...(topUsers.length
								? topUsers.map(
										({ _id, rep }, index) =>
											`${index + 1}. <@${_id}>: ${rep.toLocaleString("en-US")}`,
									)
								: ["No user data yet."]),
						].join("\n"),
					)
						.addFields([
							{ name: "Last 24h", value: `${lastDay.toLocaleString("en-US")}`, inline: true },
							{ name: "Last 7d", value: `${lastWeek.toLocaleString("en-US")}`, inline: true },
							{ name: "Last 30d", value: `${last30Days.toLocaleString("en-US")}`, inline: true },
							{ name: "Last 60d", value: `${last60Days.toLocaleString("en-US")}`, inline: true },
							{ name: "Last 6 Months", value: `${last180Days.toLocaleString("en-US")}`, inline: true },
							{ name: "Last 12 Months", value: `${last365Days.toLocaleString("en-US")}`, inline: true },
						])
						.setColor(Colors.Blurple);

					await buttonInteraction.update({
						embeds: [updatedChannelEmbed],
						components: [],
					});
				}
				break
			}
			case "server": {

				const res = await Reputation.aggregate([
					{ $match: { guildId: interaction.guild.id } },
					{ $group: { _id: null, totalRep: { $sum: "$rep" } } },
				]);

				const allTime = res[0]?.totalRep ?? 0;

				const now = Date.now();
				const baseFilter = {
					guildId: interaction.guild.id,
					deleted: { $ne: true },
				};
				const countSince = (duration: number) =>
					ReputationData.countDocuments({
						...baseFilter,
						when: { $gte: new Date(now - duration) },
					});

				const [
					lastDay,
					lastWeek,
					last30Days,
					last60Days,
					last180Days,
					last365Days,
					topChannels,
				] = await Promise.all([
					countSince(24 * 60 * 60 * 1000),
					countSince(7 * 24 * 60 * 60 * 1000),
					countSince(30 * 24 * 60 * 60 * 1000),
					countSince(60 * 24 * 60 * 60 * 1000),
					countSince(180 * 24 * 60 * 60 * 1000),
					countSince(365 * 24 * 60 * 60 * 1000),
					ReputationData.aggregate<{ _id: string; rep: number }>([
						{ $match: baseFilter },
						{ $group: { _id: "$channelId", rep: { $sum: 1 } } },
						{ $sort: { rep: -1, _id: 1 } },
						{ $limit: 5 },
					]),
				]);

				const repEmbed = new EmbedBuilder()
					.setDescription(
						[
							`### :star: Reputation Statistics\n **${interaction.guild.name}** has **${allTime.toLocaleString("en-US")}** reputation.\n### :clipboard: **Top Channels**`,
							...(topChannels.length
								? topChannels.map(
										({ _id, rep }, index) =>
											`${index + 1}. <#${_id}>: ${rep.toLocaleString("en-US")}`,
									)
								: ["No channel data yet."]),
						].join("\n"),
					)
					.addFields([
						{ name: "Last 24h", value: `${lastDay.toLocaleString("en-US")}`, inline: true },
						{ name: "Last 7d", value: `${lastWeek.toLocaleString("en-US")}`, inline: true },
						{ name: "Last 30d", value: `${last30Days.toLocaleString("en-US")}`, inline: true },
						//{ name: "Last 60d", value: `${last60Days}`, inline: true },
						//{ name: "Last 180d", value: `${last180Days}`, inline: true },
					])
					.setColor(Colors.Blurple);

				const customId = uuidv4();

				const repStatsButton = new ActionRowBuilder<ButtonBuilder>().addComponents(
					new ButtonBuilder({
						customId: `${customId}_advancedStats`,
						label: "More Statistics",
						style: ButtonStyle.Secondary,
					})
				);

				const response = await interaction.editReply({
					embeds: [repEmbed],
					components: [repStatsButton],
				});

				let buttonInteraction: Awaited<
					ReturnType<typeof response.awaitMessageComponent>
				>;

				try {
					buttonInteraction = await response.awaitMessageComponent({
						time: 1_800_000,
						filter: (repStatsButton) => repStatsButton.user.id === interaction.user.id,
					});
				} catch (error) {
					await interaction.editReply({
						content: "Error occured, please try again.",
						embeds: [],
						components: [],
					});
					return;
				}

				if (buttonInteraction.customId.endsWith("_advancedStats")) {
					const updatedRepEmbed = new EmbedBuilder()
					.setDescription(
						[
							`### :star: Reputation Statistics\n **${interaction.guild.name}** has **${allTime.toLocaleString("en-US")}** reputation.\n### :clipboard: **Top Channels**`,
							...(topChannels.length
								? topChannels.map(
										({ _id, rep }, index) =>
											`${index + 1}. <#${_id}>: ${rep.toLocaleString("en-US")}`,
									)
								: ["No channel data yet."]),
						].join("\n"),
					)
					.addFields([
						{ name: "Last 24h", value: `${lastDay.toLocaleString("en-US")}`, inline: true },
						{ name: "Last 7d", value: `${lastWeek.toLocaleString("en-US")}`, inline: true },
						{ name: "Last 30d", value: `${last30Days.toLocaleString("en-US")}`, inline: true },
						{ name: "Last 60d", value: `${last60Days.toLocaleString("en-US")}`, inline: true },
						{ name: "Last 6 Months", value: `${last180Days.toLocaleString("en-US")}`, inline: true },
						{ name: "Last 12 Months", value: `${last365Days.toLocaleString("en-US")}`, inline: true },
					])
					.setColor(Colors.Blurple);

					await buttonInteraction.update({
						embeds: [updatedRepEmbed],
						components: [],
					});
				}
				break
			}
		}
	}
}
