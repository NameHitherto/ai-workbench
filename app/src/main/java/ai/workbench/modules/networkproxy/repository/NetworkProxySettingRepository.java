package ai.workbench.modules.networkproxy.repository;

import ai.workbench.modules.networkproxy.model.NetworkProxySettingEntity;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.stereotype.Repository;

/** 网络代理配置持久化仓库。 */
@Repository
public interface NetworkProxySettingRepository
    extends JpaRepository<NetworkProxySettingEntity, Long> {
}
