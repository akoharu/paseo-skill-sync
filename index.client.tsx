import type { PluginClientContext, PluginSidebarItemProps } from "@getpaseo/plugin/client";
import { SidebarRow } from "@getpaseo/plugin/client/ui";
import { host } from "./client/host";
import { MainScreen } from "./client/main-screen";
import { SkillScreen } from "./client/skill-screen";
import { GeneralSettings } from "./client/settings-screen";

function SkillsItem({ currentScreen, openScreen }: PluginSidebarItemProps) {
  return <SidebarRow icon="Layers" active={currentScreen?.screenId === "skills" || currentScreen?.screenId === "skill"} onPress={() => openScreen({ screenId: "skills" })} />;
}

export default function contribute(client: PluginClientContext) {
  host.openSettings = (id) => client.openSettings(id ?? "general");
  host.openScreen = (screenId, params) => client.openScreen({ screenId, params });
  const removers = [
    client.addScreen({ id: "skills", title: "Skills", Component: MainScreen }),
    client.addScreen({ id: "skill", title: (p) => p.name ?? "Skill", Component: SkillScreen }),
    client.addSidebarHeaderItem({ id: "skills", title: "Skills", Component: SkillsItem }),
    client.addSettingsScreen({ id: "general", title: "General", icon: "Settings", Component: GeneralSettings }),
    client.addCommandCenterItem({
      id: "open-skills",
      title: "Open skills",
      icon: "Layers",
      context: "global",
      onSelect({ openScreen }) {
        openScreen({ screenId: "skills" });
      },
    }),
  ];
  return () => {
    host.openSettings = () => {};
    for (const remove of removers) remove();
  };
}
