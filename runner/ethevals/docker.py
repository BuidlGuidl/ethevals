"""Shorten teardown of Harbor's disposable Docker containers."""
from harbor.environments.docker.docker import DockerEnvironment


class TrialDockerEnvironment(DockerEnvironment):
    async def _run_docker_compose_command(self, command, *args, **kwargs):
        # HACK: Harbor 0.28 runs "sh -c 'sleep infinity'" as PID 1. It ignores SIGTERM.
        # Docker waits ten seconds for it after Harbor has collected the files.
        # Drop this override when Harbor stops the idle container promptly.
        if (command[0] == "down" and "--volumes" in command and not self._uses_compose
                and not self._enable_egress_control and not self._is_windows_container):
            command = [*command, "--timeout", "0"]
        return await super()._run_docker_compose_command(command, *args, **kwargs)
